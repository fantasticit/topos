import { describe, expect, it, vi } from 'vitest';

import {
  performConversationRequest,
  type ConversationSurfaceRequest,
} from '@/app/routing/plugin-surface-requests.js';

const bridge = { call: vi.fn(async () => undefined) };
const owner = { pluginId: '@fixture/owner', ownerDependencies: ['@fixture/roster'] };

function create(summon?: { provider: string; id: string }): ConversationSurfaceRequest {
  return {
    capability: 'conversation.create',
    input: { prompt: '开始', ...(summon === undefined ? {} : { summon }) },
  } as ConversationSurfaceRequest;
}

describe('插件界面新建任务的召唤归属', () => {
  it.each([
    ['本插件自己', '@fixture/owner'],
    ['声明依赖的插件', '@fixture/roster'],
    ['平台专家包', 'expert-package'],
  ])('提供方是%s时放行，原样交给平台', async (_label, provider) => {
    const onCreateConversation = vi.fn();

    await expect(
      performConversationRequest(
        bridge,
        { onCreateConversation },
        create({ provider, id: 'lead' }),
        owner,
      ),
    ).resolves.toEqual({ accepted: true });
    expect(onCreateConversation).toHaveBeenCalledWith({ provider, id: 'lead' }, '开始');
  });

  it('不带召唤对象时放行', async () => {
    const onCreateConversation = vi.fn();

    await expect(
      performConversationRequest(bridge, { onCreateConversation }, create(), owner),
    ).resolves.toEqual({ accepted: true });
    expect(onCreateConversation).toHaveBeenCalledWith(undefined, '开始');
  });

  it('别家插件的召唤对象被拒绝，且不触达平台', async () => {
    const onCreateConversation = vi.fn();

    await expect(
      performConversationRequest(
        bridge,
        { onCreateConversation },
        create({ provider: '@fixture/stranger', id: 'lead' }),
        owner,
      ),
    ).rejects.toThrow(Error);
    expect(onCreateConversation).not.toHaveBeenCalled();
  });

  it('没有声明依赖时，依赖名单不会被别的字段顶替', async () => {
    const onCreateConversation = vi.fn();

    await expect(
      performConversationRequest(
        bridge,
        { onCreateConversation },
        create({ provider: '@fixture/roster', id: 'lead' }),
        { pluginId: '@fixture/owner' },
      ),
    ).rejects.toThrow(Error);
    expect(onCreateConversation).not.toHaveBeenCalled();
  });
});

it('检视分区只可打开宿主确认属于当前工作区的会话', async () => {
  const localBridge = { call: vi.fn(async () => [{ sessionId: 'new-session' }]) };
  const onOpenConversationById = vi.fn();
  const platform = { workspace: { id: 'active', name: '项目' }, onOpenConversationById };
  const open = (workspaceId: string, sessionId: string) =>
    performConversationRequest(
      localBridge,
      platform,
      { capability: 'conversation.open', input: { workspaceId, sessionId } },
      owner,
    );

  await expect(open('other', 'new-session')).rejects.toThrow();
  await expect(open('active', 'unknown')).rejects.toThrow();
  await expect(open('active', 'new-session')).resolves.toEqual({ accepted: true });
  expect(onOpenConversationById.mock.calls).toEqual([['active', 'new-session']]);
});
