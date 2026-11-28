import { describe, expect, it, vi } from 'vitest';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';
import type { Companion } from '@/types.js';

describe('每次调用的身份与生命周期', () => {
  it('无身份列表预热后用当前身份初始化主对话', async () => {
    const f = fixture();
    const control = createCompanionControl();
    const missing = vi.fn(async () => {
      throw Object.assign(new Error('缺少调用身份'), { code: 'CAPABILITY_UNAVAILABLE' });
    });
    await control.handle(
      { ...f.context, agent: { ...f.context.agent!, initializeSession: missing } },
      'companions.sidebar',
      {},
    );
    missing.mockClear();
    const initialized = vi.fn(async () => undefined);
    const current = {
      ...f.context,
      agent: { ...f.context.agent!, initializeSession: initialized },
    };
    const rows = (await control.handle(current, 'companions.list', {})) as Companion[];
    await control.handle(current, 'companions.ensure-main', { id: rows[0]!.id });
    expect(initialized).toHaveBeenCalledWith(rows[0]!.canonicalSessionId, 'w1', expect.anything());
    expect(missing).not.toHaveBeenCalled();
  });

  it('首次调用取消后不污染后续读取与执行器', async () => {
    const f = fixture();
    const control = createCompanionControl();
    const controller = new AbortController();
    await control.handle({ ...f.context, signal: controller.signal }, 'companions.sidebar', {});
    controller.abort();
    const rows = (await control.handle(f.context, 'companions.list', {})) as Companion[];
    const result = await control.handle(f.context, 'conversations.send', {
      requestId: 'fresh',
      conversationId: rows[0]!.conversationId,
      text: '核对当前调用',
    });
    expect(result).toMatchObject({ turn: { status: 'running' } });
    expect(f.submit).toHaveBeenCalledTimes(1);
  });
});
