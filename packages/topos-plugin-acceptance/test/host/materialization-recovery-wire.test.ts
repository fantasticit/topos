import { createHash } from 'node:crypto';

import { openSessionLog, type SessionEvent } from '@topos/core';
import {
  MATERIALIZATION_RECOVERED_NOTICE_CODE,
  parseServerFrame,
  TOOL_PRESENTATION_PENDING_TYPE,
  type ServerFrame,
} from '@topos/core/protocol';
import {
  applySessionMaterializationFrame,
  sessionMaterializationPending,
} from '@topos/app/session-materialization';
import { applyFrame, emptyTranscript } from '@topos/app/transcript';
import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { tempHome } from '@host-test/support.js';

const hosts: ToposHost[] = [];

afterEach(() => {
  hosts.splice(0).forEach((host) => host.dispose());
});

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, nested]) => nested !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, canonical(nested)]),
  );
}

function digest(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

async function plantPending(host: ToposHost, sessionId: string): Promise<void> {
  await host.createWorkspace('w1', 'w1');
  const workspace = await host.workspaceOf('w1');
  const message: SessionEvent = {
    type: 'assistant.message',
    toolCalls: [{ callId: 'call-restart', name: 'opaque-plugin-tool' }],
  };
  const owner = '@topos/plugin-example';
  const uiPresentation = { title: '插件操作', tone: 'indigo' as const, icon: 'plug' };
  await workspace.events.append(sessionId, [
    message,
    {
      type: 'extension',
      extType: TOOL_PRESENTATION_PENDING_TYPE,
      payload: {
        type: TOOL_PRESENTATION_PENDING_TYPE,
        targetDigest: digest(message),
        calls: [
          {
            callId: 'call-restart',
            toolName: 'opaque-plugin-tool',
            owner,
            uiPresentation,
            descriptorDigest: digest({ owner, toolName: 'opaque-plugin-tool', uiPresentation }),
          },
        ],
      },
    },
  ]);
}

function framesOf(envelope: AgentEnvelope): readonly ServerFrame[] {
  let raw: readonly unknown[] = [];
  if (envelope.type === 'frame') {
    raw = [envelope.frame];
  } else if (envelope.type === 'frames') {
    raw = envelope.frames;
  }
  return raw.flatMap((value) => {
    const decoded = parseServerFrame(value);
    return decoded.ok ? [decoded.frame] : [];
  });
}

describe('持久 pending 的 Host → App 启动恢复接线', () => {
  it('重启回放先锁住当前会话，attach 后台恢复后由 App 同一判据解封', async () => {
    const home = await tempHome();
    const seed = new ToposHost({ home, homedir: home, env: {} });
    hosts.push(seed);
    await plantPending(seed, 'pending-wire');
    seed.dispose();
    hosts.splice(hosts.indexOf(seed), 1);

    const host = new ToposHost({ home, homedir: home, env: {} });
    hosts.push(host);
    host.selectWorkspace('w1');
    let appPending: ReadonlySet<string> = new Set();
    let transcript = emptyTranscript();
    const receivedFrames: ServerFrame[] = [];
    let reportRecovered!: () => void;
    const recovered = new Promise<void>((resolve) => {
      reportRecovered = resolve;
    });
    const listener = (envelope: AgentEnvelope): void => {
      for (const frame of framesOf(envelope)) {
        receivedFrames.push(frame);
        appPending = applySessionMaterializationFrame(appPending, 'pending-wire', frame);
        transcript = applyFrame(transcript, frame);
        if (
          frame.kind === 'event' &&
          frame.event.type === 'notice' &&
          frame.event.code === MATERIALIZATION_RECOVERED_NOTICE_CODE
        ) {
          reportRecovered();
        }
      }
    };
    const stop = host.onEnvelope(listener);

    await host.replayHistory(listener, 'pending-wire');
    expect(sessionMaterializationPending(appPending, 'pending-wire')).toBe(true);

    host.attach(listener, 'pending-wire');
    await recovered;
    expect(sessionMaterializationPending(appPending, 'pending-wire')).toBe(false);
    const recoveredTool = transcript.rows.find((row) => row.callId === 'call-restart');
    expect(recoveredTool).toMatchObject({
      kind: 'tool',
      name: 'opaque-plugin-tool',
      uiPresentation: { title: '插件操作', tone: 'indigo', icon: 'plug' },
    });
    expect(transcript.rows.filter((row) => row.callId === 'call-restart')).toHaveLength(1);
    expect(
      receivedFrames.filter(
        (frame) =>
          frame.kind === 'event' &&
          frame.event.type === 'tool.started' &&
          frame.event.callId === 'call-restart',
      ),
    ).toHaveLength(1);

    const workspace = await host.workspaceOf('w1');
    await expect(
      openSessionLog({ store: workspace.events, sessionId: 'pending-wire' }).append([
        { type: 'user.message', text: '恢复后继续' },
      ]),
    ).resolves.toMatchObject({ from: 5, to: 5 });
    stop();
  });
});
