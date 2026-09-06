/**
 * **界面上挑的那个模型，要跟着这一次提交发出去。**
 *
 * 那个下拉在输入框旁边，用户挑的是"这一段对话用它"。此前它调的是 `model.select`
 * ——那是**改全局默认**：他开着的另一个会话会在下一轮悄悄换掉模型，而那边界面上
 * 显示的还是原来那个。
 *
 * 判据落在**发出去的 RPC 参数**上：断言界面状态里 `currentModelId` 变了，只能证明
 * 界面自己知道，证明不了这次运行真的用了它。
 */
import { describe, expect, it, vi } from 'vitest';

import { submitTurn } from '@/features/conversation/data/session-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(): HostBridge & { readonly calls: { method: string; params?: unknown }[] } {
  const calls: { method: string; params?: unknown }[] = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: unknown) => {
      calls.push({ method, params });
      return {};
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('提交时带上模型', () => {
  it('挑了哪个就发哪个', async () => {
    const bridge = fakeBridge();

    await submitTurn(bridge, 's1', '干点活', 'workspace-write', 'p2');

    expect(bridge.calls[0]?.params).toMatchObject({ modelProfileId: 'p2' });
  });

  it('没挑就不带这个字段——那表示"用全局默认"，不是"用一个空的"', async () => {
    const bridge = fakeBridge();

    await submitTurn(bridge, 's1', '干点活', 'workspace-write');

    expect(Object.hasOwn(bridge.calls[0]?.params as object, 'modelProfileId')).toBe(false);
  });

  it('**不再顺手改全局默认**——另一个会话不该被这次选择影响', async () => {
    const bridge = fakeBridge();

    await submitTurn(bridge, 's1', '干点活', 'workspace-write', 'p2');

    expect(bridge.calls.map((one) => one.method)).not.toContain('model.select');
  });
});

/**
 * **接线**：上面那些只证明 `submitTurn` 自己是对的。选择器挑的那个档案得真的一路
 * 走到它——中间断一处，界面上显示着乙、跑的却是甲，而没有任何地方会报错。
 */
describe('选择器到提交的这一路', () => {
  it('输入框构造的载荷里带着当前选中的模型', async () => {
    const { buildPayload } = await import('@/shared/lib/slash.js');

    const payload = buildPayload({
      workspaceId: 'w1',
      sandboxMode: 'workspace-write',
      text: '干点活',
      modelProfileId: 'p2',
    });

    expect(payload.modelProfileId).toBe('p2');
  });

  it('没选中时载荷里不带这个字段——那表示用全局默认', async () => {
    const { buildPayload } = await import('@/shared/lib/slash.js');

    const payload = buildPayload({
      workspaceId: 'w1',
      sandboxMode: 'workspace-write',
      text: '干点活',
    });

    expect(payload.modelProfileId).toBeUndefined();
  });
});
