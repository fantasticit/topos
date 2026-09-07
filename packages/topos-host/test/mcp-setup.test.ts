import { describe, expect, it, vi } from 'vitest';
import { waitForMcpServices } from '@/mcp-setup.js';

const service = {
  serverId: 'research',
  name: '资料检索',
  toolPatterns: ['mcp__research__search*'],
};

describe('任务内服务配置', () => {
  it('已有能力不请求配置；缺失时重新验证后自动继续', async () => {
    const probe = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const ask = vi.fn().mockResolvedValue({ outcome: 'answered', choiceId: 'ready' });
    await waitForMcpServices([service], { probe, ask, signal: new AbortController().signal });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[0]?.[0].configuration.service).toEqual(service);
    ask.mockClear();
    await waitForMcpServices([service], {
      probe: async () => true,
      ask,
      signal: new AbortController().signal,
    });
    expect(ask).not.toHaveBeenCalled();
  });
  it('配置失败继续等待，跳过只结束当前服务的等待', async () => {
    const ask = vi
      .fn()
      .mockResolvedValueOnce({ outcome: 'answered', choiceId: 'ready' })
      .mockResolvedValueOnce({ outcome: 'answered', choiceId: 'skip' });
    const probe = vi.fn().mockResolvedValue(false);
    await waitForMcpServices([service], { probe, ask, signal: new AbortController().signal });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it('用户停止后不恢复；无人应答时不循环弹卡', async () => {
    const controller = new AbortController();
    const ask = vi.fn(async () => {
      controller.abort();
      return { outcome: 'cancelled' as const };
    });
    await expect(
      waitForMcpServices([service], { probe: async () => false, ask, signal: controller.signal }),
    ).rejects.toThrow();
    const unavailable = vi.fn().mockResolvedValue({ outcome: 'unavailable' });
    await waitForMcpServices([service], {
      probe: async () => false,
      ask: unavailable,
      signal: new AbortController().signal,
    });
    expect(unavailable).toHaveBeenCalledTimes(1);
  });
});

describe('需求与实际工具匹配', () => {
  it('每组前缀都需要实际工具，不允许同名服务空工具通过', async () => {
    const { serviceToolsAvailable } = await import('@/mcp-setup.js');
    const required = {
      ...service,
      toolPatterns: ['mcp__research__search*', 'mcp__research__read'],
    };
    expect(serviceToolsAvailable(required, [])).toBe(false);
    expect(serviceToolsAvailable(required, ['mcp__research__search_web'])).toBe(false);
    expect(
      serviceToolsAvailable(required, ['mcp__research__search_web', 'mcp__research__read']),
    ).toBe(true);
  });
});
