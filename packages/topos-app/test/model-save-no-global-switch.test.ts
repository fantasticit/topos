/**
 * **保存一个模型档案，不等于「以后都用它」。**
 *
 * 用户实测报的形态：给插件配一个模型（生图要 `gpt-image-1` 那种另一个端点的模型），
 * 保存之后**对话的模型跟着切过去了**——而他从没点过"用这个"。
 *
 * 根因是 `saveModel` 在 `model.upsert` 之后**无条件** `model.select`，而
 * `model.select` 改的是**全局默认**。输入框旁边那个下拉为同一个病搬过一次家
 * （`session-model-submit.test.ts`：「此前它调的是 `model.select`——那是改全局默认，
 * 他开着的另一个会话会在下一轮悄悄换掉模型」），这是它漏掉的第二处。
 *
 * 判据落在**发出去的 RPC** 上，不是本地状态：断言界面上 `currentModelId` 没变，
 * 只能证明界面自己知道，证明不了没去改宿主那份全局默认。
 */
import { describe, expect, it, vi } from 'vitest';

import { saveModel } from '@/app-flows.js';
import type { HostBridge } from '@/host-bridge.js';

const DRAFT = { id: 'img-gen', displayName: '生图', model: 'gpt-image-1' };

/** 一个假宿主。`currentId` 决定这台机器上有没有当前模型。 */
function fakeBridge(currentId: string | null): HostBridge & {
  readonly calls: { method: string; params?: unknown }[];
} {
  const calls: { method: string; params?: unknown }[] = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: unknown) => {
      calls.push({ method, params });
      if (method === 'model.list') {
        return { currentId, profiles: [] };
      }
      return {};
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('保存模型档案不改全局默认', () => {
  it('已经有当前模型时，保存一个新档案不发 model.select', async () => {
    const bridge = fakeBridge('chat-main');

    await saveModel(bridge, DRAFT, () => undefined);

    expect(bridge.calls.map((one) => one.method)).toContain('model.upsert');
    expect(bridge.calls.map((one) => one.method)).not.toContain('model.select');
  });

  /**
   * **唯一保留的那种情形**：这台机器上一个当前模型都没有。那不是替用户做决定，
   * 是引导——没有默认就一句话都发不出去。
   */
  it('一个当前模型都没有时才设默认，且设的正是刚保存的那个', async () => {
    const bridge = fakeBridge(null);

    await saveModel(bridge, DRAFT, () => undefined);

    const select = bridge.calls.find((one) => one.method === 'model.select');
    expect(select).toBeDefined();
    expect((select?.params as { profileId?: string } | undefined)?.profileId).toBe('img-gen');
  });
});
