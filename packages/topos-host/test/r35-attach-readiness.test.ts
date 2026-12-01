import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { canonicalSessionEventDigest, openSessionLog } from '@topos/core';
import {
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
} from '@topos/core/protocol';
import { expect, it, vi } from 'vitest';
import { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';

it.each(['running', 'idle'] as const)(
  'R35 原任务为 %s 时，磁盘历史目标 attach 完成给出就绪收尾',
  async (phase) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-r35-ready-'));
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await host.createWorkspace('w', '工作区', path.join(home, 'workspace'));
      host.selectWorkspace('w');
      const workspace = await host.workspaceOf('w');
      await openSessionLog({ store: workspace.events, sessionId: 'b' }).append([
        { type: 'session.started', sessionId: 'b' },
        { type: 'user.message', text: '历史输入' },
        { type: 'assistant.message', text: '历史输出' },
      ]);
      await host.createSession('a', 'w');
      host.sessions.setPhase('a', phase);
      const seen: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope) => {
        seen.push(envelope);
      };
      const stop = host.onEnvelope(listener);
      host.attach(listener, 'a');
      const listed = await host.listSessions('w');
      expect(listed.some((one) => one.sessionId === 'b')).toBe(true);
      expect(host.sessions.get('b')).toBeUndefined();
      await host.replayHistory(listener, 'b');
      await host.attach(listener, 'b');
      const target = seen.filter((one) => 'sessionId' in one && one.sessionId === 'b');
      console.info(
        'R35_HOST_READY',
        JSON.stringify({
          running: host.sessions.get('a')?.phase,
          listed: listed.map(({ sessionId }) => sessionId),
          targetMemory: host.sessions.get('b') !== undefined,
          targetTypes: target.map(({ type }) => type),
          ready: target.some((one) => one.type === 'status' && one.pending !== undefined),
        }),
      );
      expect(host.sessions.get('a')?.phase).toBe(phase);
      expect(host.sessions.get('b')).toBeUndefined();
      expect(await host.listSessions('w')).toEqual(listed);
      const journal = host.journalOf('a', 'still-attached');
      host.emitFrame(
        'a',
        journal.event({ type: 'message.delta', channel: 'answer', text: '后续输出' }),
      );
      expect(seen.some((one) => one.type === 'frame' && one.sessionId === 'a')).toBe(true);
      stop();
      expect(target.some((one) => one.type === 'frames')).toBe(true);
      expect(target.at(-1)).toMatchObject({
        type: 'status',
        sessionId: 'b',
        phase: 'idle',
        statusRevision: 0,
        pending: [],
      });
    } finally {
      await host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  },
);

it.each(['empty', 'missing', 'unreadable'] as const)(
  'R35 历史为 %s 时沿用空内容降级并完成 attach',
  async (history) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-r35-empty-'));
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await host.createWorkspace('w', '工作区', path.join(home, 'workspace'));
      host.selectWorkspace('w');
      const workspace = await host.workspaceOf('w');
      if (history === 'empty') {
        await openSessionLog({ store: workspace.events, sessionId: 'b' }).append([
          { type: 'session.started', sessionId: 'b' },
        ]);
      }
      const read =
        history === 'unreadable'
          ? vi.spyOn(workspace.events, 'read').mockImplementation(() => {
              throw new Error('读取失败');
            })
          : undefined;
      const seen: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope) => {
        seen.push(envelope);
      };
      try {
        await host.replayHistory(listener, 'b');
        await host.attach(listener, 'b');
      } finally {
        read?.mockRestore();
      }
      expect(seen.at(-1)).toMatchObject({
        type: 'status',
        sessionId: 'b',
        phase: 'idle',
        pending: [],
      });
      expect(host.sessions.get('b')).toBeUndefined();
    } finally {
      await host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  },
);

it.each(['disk', 'in-process'] as const)(
  'R35 %s 目标的就绪信号先于 detach，取消后不再定向投递',
  async (target) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-r35-detach-'));
    const host = new ToposHost({ home, homedir: home, env: {} });
    let releaseWorkspace!: () => void;
    const released = new Promise<void>((resolve) => {
      releaseWorkspace = resolve;
    });
    try {
      await host.createWorkspace('w', '工作区', path.join(home, 'workspace'));
      host.selectWorkspace('w');
      if (target === 'in-process') {
        await host.createSession('b', 'w');
      }
      const workspace = await host.workspaceOf('w');
      await openSessionLog({ store: workspace.events, sessionId: 'b' }).append([
        { type: 'session.started', sessionId: 'b' },
      ]);
      const message = {
        type: 'assistant.message' as const,
        toolCalls: [{ callId: 'call', name: 'opaque-tool' }],
      };
      const descriptor = {
        owner: '@topos/plugin-example',
        toolName: 'opaque-tool',
        uiPresentation: { icon: 'plug', title: '插件操作', tone: 'indigo' as const },
      };
      await workspace.events.append('b', [
        message,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_PENDING_TYPE,
          payload: {
            type: TOOL_PRESENTATION_PENDING_TYPE,
            targetDigest: canonicalSessionEventDigest(message),
            calls: [
              {
                callId: 'call',
                ...descriptor,
                descriptorDigest: createHash('sha256')
                  .update(JSON.stringify(descriptor))
                  .digest('hex'),
              },
            ],
          },
        },
      ]);
      const seen: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope) => {
        seen.push(envelope);
      };
      const stop = host.onEnvelope(listener);
      await host.replayHistory(listener, 'b');
      const recovering = () => undefined;
      const stopRecovering = host.onEnvelope(recovering);
      await host.attach(recovering, 'b');
      stopRecovering();
      const recovered = await openSessionLog({ store: workspace.events, sessionId: 'b' }).records();
      expect(
        recovered.some(
          (one) =>
            one.value.type === 'extension' && one.value.extType === TOOL_PRESENTATION_RECEIPT_TYPE,
        ),
      ).toBe(true);
      const workspaceOf = host.workspaceOf.bind(host);
      let reportEntered!: () => void;
      const entered = new Promise<void>((resolve) => {
        reportEntered = resolve;
      });
      const gate = vi.spyOn(host, 'workspaceOf').mockImplementation(async (id) => {
        reportEntered();
        await released;
        return workspaceOf(id);
      });
      try {
        const attached = host.attach(listener, 'b');
        await entered;
        expect(seen.filter((one) => one.type === 'status')).toEqual([
          {
            type: 'status',
            sessionId: 'b',
            phase: 'idle',
            statusRevision: host.sessions.get('b')?.statusRevision ?? 0,
            pending: [],
          },
        ]);
        const beforeDetach = [...seen];
        host.detach(listener, 'b');
        releaseWorkspace();
        await attached;
        expect(seen).toEqual(beforeDetach);
      } finally {
        releaseWorkspace();
        gate.mockRestore();
        stop();
      }
    } finally {
      releaseWorkspace();
      await host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  },
);
