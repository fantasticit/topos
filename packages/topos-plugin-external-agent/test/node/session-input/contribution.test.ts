/**
 * 会话输入认领的**对外那一层**（`session-input/index.ts`）：
 *
 * - 平台按注册顺序问的认领者：本插件这一代还没打开用户作用域时一句都不认领、队列一律「找不到」，
 *   打开之后原样转给当前那一份；平台收回召唤来的会话时，没有召唤端口就什么都不做；
 * - 宿主端口拼上会话输入：任务通知、对话收场与交接授权都经它；没有会话输入时通知只记不报、
 *   交接一律不授权；
 * - 对话任务的委派会话标识挂在所属会话名下，每次各不相同。
 */
import { describe, expect, it, vi } from 'vitest';

import type { PluginSessionInputContext } from '@topos/plugin-node-api';

import type { ExternalRuntimeHostOptions } from '@/node/host-runtime.js';
import {
  createConversationChild,
  externalSessionInputContribution,
  withSessionInputs,
  type ExternalSessionInputs,
} from '@/node/session-input/index.js';

const SESSION = { sessionId: 'parent', workspaceId: 'workspace' };
const CONTEXT = { session: SESSION } as unknown as PluginSessionInputContext;

function inputsDouble() {
  return {
    claim: vi.fn(async () => ({ kind: 'claimed' as const, start: () => undefined })),
    act: vi.fn(async () => ({ ok: true })),
    observe: vi.fn(),
    quiesce: vi.fn(async () => undefined),
    authorizeHandoff: vi.fn(async () => true),
    permissionFor: vi.fn(() => undefined),
  };
}

describe('平台问的认领者', () => {
  it('用户作用域还没打开时不认领，队列一律「找不到」；收回会话时没有召唤端口就不动', async () => {
    const contribution = externalSessionInputContribution(() => undefined);

    await expect(contribution.claim(CONTEXT)).resolves.toEqual({ kind: 'unclaimed' });
    await expect(
      contribution.queue?.act(SESSION, 'remove', { id: 'q1' }, {} as never),
    ).resolves.toEqual({ ok: false, reason: 'not-found' });
    await expect(contribution.release?.({ session: SESSION } as never)).resolves.toBeUndefined();
  });

  it('打开之后原样转给当前那一份', async () => {
    const inputs = inputsDouble();
    const contribution = externalSessionInputContribution(
      () => inputs as unknown as ExternalSessionInputs,
    );

    await expect(contribution.claim(CONTEXT)).resolves.toMatchObject({ kind: 'claimed' });
    await expect(
      contribution.queue?.act(SESSION, 'promote', { id: 'q1' }, {} as never),
    ).resolves.toEqual({ ok: true });
    expect(inputs.claim).toHaveBeenCalledWith(CONTEXT);
    expect(inputs.act).toHaveBeenCalledWith(SESSION, 'promote', { id: 'q1' }, {});
  });
});

describe('宿主端口拼上会话输入', () => {
  const host = { userId: 'local' } as unknown as ExternalRuntimeHostOptions;

  it('任务通知、对话收场与交接授权都经会话输入', async () => {
    const inputs = inputsDouble();
    const options = withSessionInputs(host, inputs as unknown as ExternalSessionInputs);

    options.notify({ id: 't' } as never, { type: 'text' } as never);
    await options.abortConversations();

    expect(inputs.observe).toHaveBeenCalledWith({ id: 't' }, { type: 'text' });
    expect(inputs.quiesce).toHaveBeenCalledOnce();
    expect(options.authorizeHandoff).toBe(inputs.authorizeHandoff);
    expect(options.permissionFor).toBe(inputs.permissionFor);
    expect(options.createConversationChild).toBe(createConversationChild);
  });

  it('没有会话输入时通知只记不报，交接一律不授权，执行方也没有权限申请端口', async () => {
    const options = withSessionInputs(host, undefined);

    expect(() => options.notify({ id: 't' } as never)).not.toThrow();
    expect(options.abortConversations()).toBeUndefined();
    expect(options).not.toHaveProperty('authorizeHandoff');
    expect(options).not.toHaveProperty('permissionFor');
  });
});

describe('委派会话标识', () => {
  it('挂在所属会话名下，每次各不相同', async () => {
    const request = { ownerSessionId: 'parent' } as Parameters<typeof createConversationChild>[0];
    const [one, two] = await Promise.all([
      createConversationChild(request),
      createConversationChild(request),
    ]);

    expect(one.startsWith('parent--external-')).toBe(true);
    expect(one).not.toBe(two);
  });
});
