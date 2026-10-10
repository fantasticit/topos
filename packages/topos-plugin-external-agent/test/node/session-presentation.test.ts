import { describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import type {
  PluginPresentOptions,
  PluginPresentTarget,
  PluginSessionPresenter,
} from '@topos/plugin-node-api';
import type { ExternalTask } from '@/task-types.js';
import { EXTERNAL_SPEECH_FRAME } from '@/conversation-message.js';
import {
  createExternalSessionPresentation,
  withSessionPresentation,
} from '@/node/session-presentation.js';
import type { ExternalRuntimeBaseOptions } from '@/node/host-runtime.js';
import { createMemberActivityRouter, type MemberActivity } from '@/member-activity.js';
import { memoryFileLibrary } from './file-library-fixture.js';

interface Presented {
  readonly target: PluginPresentTarget;
  readonly events: readonly AgentEvent[];
  readonly options: PluginPresentOptions | undefined;
}

function recordingPresenter(): PluginSessionPresenter & { readonly calls: Presented[] } {
  const calls: Presented[] = [];
  return {
    calls,
    async present(target, events, options) {
      calls.push({ target, events, options });
    },
  };
}

const owner = {
  log: { append: async () => ({ from: 1, to: 1 }), records: async () => [] },
} as unknown as SessionContext;

function taskOf(origin?: 'member'): ExternalTask {
  return {
    id: 'task',
    workspaceId: 'workspace',
    ownerSessionId: 'owner',
    delivery: 'conversation',
    profile: { provider: 'claude', name: 'Claude Code' },
    current: { id: 'turn' },
    ...(origin === undefined ? {} : { origin }),
  } as ExternalTask;
}

describe('过程帧经平台呈现端口落盘并推送', () => {
  it('一帧一次 present：落盘且推送、归入这一轮、载荷只带任务与轮次', async () => {
    const presenter = recordingPresenter();
    const presentation = createExternalSessionPresentation({
      openSession: async () => owner,
      presenter,
      files: memoryFileLibrary(),
    });

    await presentation.observe(taskOf(), {
      kind: 'provider',
      at: 1,
      instructionId: 'turn',
      data: { kind: 'text', text: 'PARTIAL' },
    });

    expect(presenter.calls.length).toBeGreaterThan(0);
    for (const call of presenter.calls) {
      expect(call.target).toEqual({ sessionId: 'owner', workspaceId: 'workspace' });
      expect(call.events).toHaveLength(1);
      expect(call.options?.runId).toBe('turn');
      expect(call.options?.payload).toEqual({ taskId: 'task', instructionId: 'turn' });
    }
    expect(presenter.calls.map((call) => call.options?.delivery)).toContain('both');
    expect(JSON.stringify(presenter.calls)).toContain('PARTIAL');
  });

  it('团队成员派出的任务同样推送：不再有「先在这条会话里 @ 过」的对话状态闸', async () => {
    const presenter = recordingPresenter();
    const presentation = createExternalSessionPresentation({
      openSession: async () => owner,
      presenter,
      files: memoryFileLibrary(),
    });

    await presentation.observe(taskOf('member'), {
      kind: 'provider',
      at: 1,
      instructionId: 'turn',
      data: { kind: 'text', text: 'MEMBER' },
    });

    expect(JSON.stringify(presenter.calls)).toContain('MEMBER');
  });

  it('派活方给了归并键时每一帧都原样带上，没给就不带', async () => {
    const presenter = recordingPresenter();
    const presentation = createExternalSessionPresentation({
      openSession: async () => owner,
      presenter,
      files: memoryFileLibrary(),
    });
    const event = {
      kind: 'provider' as const,
      at: 1,
      instructionId: 'turn',
      data: { kind: 'text' as const, text: 'MEMBER' },
    };

    await presentation.observe({ ...taskOf('member'), correlationKey: 'w-1' }, event);
    const correlated = presenter.calls.splice(0);
    await presentation.observe(taskOf(), event);

    expect(correlated.length).toBeGreaterThan(0);
    expect(correlated.map((call) => call.options?.correlation)).toEqual(
      correlated.map(() => ({ key: 'w-1' })),
    );
    expect(presenter.calls.map((call) => call.options?.correlation)).toEqual(
      presenter.calls.map(() => undefined),
    );
  });
});

describe('成员任务的过程流交给派活方（执行导轨 B1）', () => {
  const event = {
    kind: 'provider' as const,
    at: 1,
    instructionId: 'turn',
    data: { kind: 'text' as const, text: 'MEMBER-STEP' },
  };

  it('成员任务的帧只落盘不推送，并按归并键交给登记了这次任务的出口', async () => {
    const presenter = recordingPresenter();
    const memberActivity = createMemberActivityRouter();
    const seen: MemberActivity[] = [];
    memberActivity.register('member-a', 'w-1', (one) => seen.push(one));
    const presentation = createExternalSessionPresentation({
      openSession: async () => owner,
      presenter,
      files: memoryFileLibrary(),
      memberActivity,
    });

    await presentation.observe(
      { ...taskOf('member'), sessionId: 'member-a', correlationKey: 'w-1' },
      event,
    );

    expect(presenter.calls.length).toBeGreaterThan(0);
    expect(new Set(presenter.calls.map((call) => call.options?.transcript))).toEqual(
      new Set([false]),
    );
    expect(seen.map((one) => one.key)).toEqual(seen.map(() => 'w-1'));
    expect(JSON.stringify(seen)).toContain('MEMBER-STEP');
  });

  it('别的成员任务的过程一条都到不了这个出口；不是成员任务照旧推送', async () => {
    const presenter = recordingPresenter();
    const memberActivity = createMemberActivityRouter();
    const seen: MemberActivity[] = [];
    memberActivity.register('member-a', 'w-1', (one) => seen.push(one));
    const presentation = createExternalSessionPresentation({
      openSession: async () => owner,
      presenter,
      files: memoryFileLibrary(),
      memberActivity,
    });

    await presentation.observe(
      { ...taskOf('member'), sessionId: 'member-b', correlationKey: 'w-2' },
      event,
    );
    const member = presenter.calls.splice(0);
    await presentation.observe(
      { ...taskOf(), sessionId: 'member-a' },
      { ...event, instructionId: 'turn-2' },
    );

    expect(seen).toEqual([]);
    // 成员任务即使没有出口也只留作记录；不是成员任务照旧进转录。
    expect(new Set(member.map((call) => call.options?.transcript))).toEqual(new Set([false]));
    expect(presenter.calls.map((call) => call.options?.transcript)).not.toContain(false);
  });
});

describe('拼装宿主端口与插件自建呈现', () => {
  const host = {
    openSession: async () => owner,
    notify: vi.fn(),
  } as unknown as ExternalRuntimeBaseOptions;

  it('组合根没签发呈现端口时原样返回：不呈现过程帧，也不声称已呈现', () => {
    const options = withSessionPresentation(host, undefined, memoryFileLibrary());

    expect(options).toBe(host);
    expect(options.observeExecution).toBeUndefined();
    expect(options.presentationRecovery).toBeUndefined();
  });

  it('签发了就接上过程、结论与恢复；发布的消息只推送不重复落盘', async () => {
    const presenter = recordingPresenter();
    const options = withSessionPresentation(host, presenter, memoryFileLibrary());

    expect(options.observeExecution).toBeTypeOf('function');
    expect(options.resultReady).toBeTypeOf('function');
    expect(options.presentationRecovery?.restoreFiles).toBeTypeOf('function');
    options.publishedMessage?.(taskOf(), { id: 'turn:m1', text: '公开消息' });
    await Promise.resolve();

    expect(presenter.calls).toHaveLength(1);
    expect(presenter.calls[0]?.options).toMatchObject({ runId: 'turn', delivery: 'live' });
    expect(presenter.calls[0]?.events[0]).toMatchObject({
      unknownType: EXTERNAL_SPEECH_FRAME,
      payload: { speech: { messageId: 'turn:m1', text: '公开消息' } },
    });
    options.notify(taskOf(), undefined);
    expect(host.notify).toHaveBeenCalledWith(taskOf(), undefined);
  });
});
