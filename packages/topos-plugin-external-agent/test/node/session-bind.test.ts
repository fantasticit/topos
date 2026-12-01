/**
 * **固定引擎会话的绑定**（C8-7，自宿主 `legacy-external-session.ts` 与 `session.create.engine` 迁入）：
 * 先写归属事实、再落绑定、再留本插件命名空间的绑定留痕；档案缺席、目录无效、已有原生会话一律
 * 当场拒且什么都不写；控制方法只认本代的绑定端口。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sessionHolderOf, type SessionEvent } from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { upsertExternalProfile } from '@/config.js';
import { EXTERNAL_AGENT_PLUGIN_ID } from '@/session-events.js';
import { readExternalBinding } from '@/session-binding.js';
import { EXTERNAL_SUMMON_BINDING_EVENT } from '@/summon-session.js';
import { bindEngineSession } from '@/node/session-bind.js';
import { createExternalSessionBindControl } from '@/session-bind-control.js';
import { managerFixture } from '@test/manager-fixture.js';

let project: string;

beforeEach(async () => {
  project = await mkdtemp(path.join(os.tmpdir(), 'topos-external-bind-'));
});

afterEach(async () => {
  await rm(project, { recursive: true, force: true });
});

async function rig(existing: readonly SessionEvent[] = [], failAppend = false) {
  const { docs } = managerFixture();
  await upsertExternalProfile(docs, {
    id: 'codex',
    name: 'Codex',
    provider: 'codex',
    command: 'codex',
    enabled: true,
  });
  const rows: SessionEvent[] = [...existing];
  const runtime = {
    openSession: async () => ({
      log: {
        append: async (events: readonly SessionEvent[]) => {
          if (failAppend) {
            throw new Error('APPEND_FAILED');
          }
          rows.push(...events);
          return { from: 1, to: rows.length };
        },
        records: async () => rows.map((value, index) => ({ seq: index + 1, value })),
      },
    }),
  };
  return { docs, rows, ports: { userId: 'local', docs, runtime: runtime as never } };
}

const request = (overrides: Partial<{ agent: string; project: string }> = {}) => ({
  workspaceId: 'w',
  sessionId: 's',
  agent: overrides.agent ?? 'codex',
  project: overrides.project ?? project,
});

describe('固定引擎会话绑定', () => {
  it('归属与绑定留痕一次追加；追加失败撤掉刚落的绑定，日志与绑定都不留痕', async () => {
    const { docs, rows, ports } = await rig([], true);

    await expect(bindEngineSession(ports, request())).rejects.toThrow('APPEND_FAILED');
    expect(rows).toEqual([]);
    expect(await readExternalBinding(docs, 's', { userId: 'local', workspaceId: 'w' })).toBe(
      undefined,
    );
  });

  it('落绑定，再把归属与绑定留痕写进日志', async () => {
    const { docs, rows, ports } = await rig();

    await bindEngineSession(ports, request());

    expect(sessionHolderOf(rows.map((value, index) => ({ seq: index + 1, value })))).toBe(
      EXTERNAL_AGENT_PLUGIN_ID,
    );
    expect(rows.map((row) => (row.type === 'extension' ? row.extType : row.type))).toEqual([
      expect.any(String),
      EXTERNAL_SUMMON_BINDING_EVENT,
    ]);
    expect(
      await readExternalBinding(docs, 's', { userId: 'local', workspaceId: 'w' }),
    ).toMatchObject({ engine: 'external', agent: 'codex', sessionId: 's' });
  });

  it('档案缺席、目录不是目录、已有原生会话：当场拒且一个字节都不写', async () => {
    const file = path.join(project, 'file.txt');
    await writeFile(file, 'x');
    for (const [events, input] of [
      [[], request({ agent: 'missing' })],
      [[], request({ project: file })],
      [[{ type: 'user.message', text: '原生会话', at: 1 } as SessionEvent], request()],
    ] as const) {
      const { docs, rows, ports } = await rig(events);
      await expect(bindEngineSession(ports, input)).rejects.toThrow();
      expect(rows).toHaveLength(events.length);
      expect(await readExternalBinding(docs, 's', { userId: 'local', workspaceId: 'w' })).toBe(
        undefined,
      );
    }
  });

  it('空会话判据与宿主同源：只有 session.started、没有用户消息的会话可以绑定（p1-0 E1/E5）', async () => {
    const started = { type: 'session.started', sessionId: 's', at: 1 } as SessionEvent;
    const { docs, ports } = await rig([started]);
    await bindEngineSession(ports, request());
    expect(
      await readExternalBinding(docs, 's', { userId: 'local', workspaceId: 'w' }),
    ).toMatchObject({ agent: 'codex' });
  });

  it('控制方法只认本代的绑定端口，端口缺席即明确不可用', async () => {
    const { ports } = await rig();
    const scope = { assertActive: () => ({}) as never, onInvalidate: () => () => undefined };
    const live = createExternalSessionBindControl((given) => (given === scope ? ports : undefined));
    const context = { home: '/', userScope: scope, workspaceId: 'w' };

    await expect(
      live.handle(context, 'external-agent.session.bind', {
        sessionId: 's',
        agent: 'codex',
        project,
      }),
    ).resolves.toEqual({ sessionId: 's', workspaceId: 'w' });
    await expect(
      live.handle({ ...context, userScope: { ...scope } }, 'external-agent.session.bind', {
        sessionId: 's',
        agent: 'codex',
        project,
      }),
    ).rejects.toThrow('不可用');
  });

  it('固定基线与联网权限由依赖插件请求，随独立对话一起保存', async () => {
    const { docs, ports } = await rig();
    const scope = { assertActive: () => ({}) as never, onInvalidate: () => () => undefined };
    const control = createExternalSessionBindControl(() => ({
      ...ports,
      async createSession(workspaceId, options) {
        expect(workspaceId).toBe('w');
        await options?.prepare?.('repair');
        return 'repair';
      },
    }));
    const context = { home: '/', userScope: scope, workspaceId: 'w' };
    const params = {
      workspaceId: 'w',
      agent: 'codex',
      project,
      startCommit: '1'.repeat(40),
      allowNetwork: true,
    };
    await expect(control.handle(context, 'external-agent.session.bind', params)).rejects.toThrow();
    const peerCaller = { id: 'repair-plugin', version: '0.0.1', generation: 1 };
    await expect(
      control.handle({ ...context, peerCaller }, 'external-agent.session.bind', params),
    ).resolves.toEqual({ sessionId: 'repair', workspaceId: 'w' });
    expect(
      await readExternalBinding(docs, 'repair', { userId: 'local', workspaceId: 'w' }),
    ).toMatchObject({ startCommit: params.startCommit, allowNetwork: true });
  });
});
