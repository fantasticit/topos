// @vitest-environment jsdom
/**
 * 输入框工具条上的用量入口（`composer-addon` 槽）的**接线那一半**：
 *
 * - 挂载时连上本界面、跟随外观，再轮询当前会话与工作区，按「工作区 + 会话」发问；
 * - 算出来的比例上报给平台画圆环，读失败时落到告警态；
 * - 浮层开合只看得见视口塌成 0——重新展开那一下要重取；
 * - 只在看得见时上报高度（藏起来时量出来的高度是假数）；
 * - 入口脚本挂载失败时在根节点上标出失败态。
 *
 * 判据一律落在结构属性与调用参数上，不断言文案。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONTEXT_USAGE_METHOD } from '@/usage-method';

const hoisted = vi.hoisted(() => ({ connect: vi.fn() }));

vi.mock('@topos/plugin-ui-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@topos/plugin-ui-api')>()),
  connectPluginSurface: hoisted.connect,
}));

const USAGE = {
  estimatedTokens: 50,
  limitTokens: 200,
  limitSource: 'configured',
  unsizedBlobs: 0,
  parts: [{ kind: 'conversation', estimatedTokens: 50 }],
};

interface FakeOptions {
  readonly appearance?: () => Promise<unknown>;
  readonly workspace?: unknown;
  readonly read?: () => Promise<unknown>;
}

function fakeClient(options: FakeOptions = {}) {
  const call = vi.fn((method: string) => {
    switch (method) {
      case 'appearance.tokens':
        return (
          options.appearance ?? (() => Promise.resolve({ appearance: { scheme: 'dark' } }))
        )();
      case 'conversation.current':
        return Promise.resolve({ sessionId: 's1', phase: 'idle' });
      case 'workspace.current':
        return Promise.resolve(
          'workspace' in options ? options.workspace : { workspace: { id: 'w1' } },
        );
      default:
        return Promise.reject(new Error(`unexpected ${method}`));
    }
  });
  const callControl = vi.fn(options.read ?? (() => Promise.resolve(USAGE)));
  const report = vi.fn((_summary: object) => Promise.resolve());
  return { call, callControl, report };
}

const observers: (() => void)[] = [];

class FakeResizeObserver {
  constructor(callback: () => void) {
    observers.push(callback);
  }
  observe(): void {}
  disconnect(): void {}
}

function setViewport(width: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  window.dispatchEvent(new Event('resize'));
}

async function mounted(client: ReturnType<typeof fakeClient>): Promise<HTMLElement> {
  hoisted.connect.mockResolvedValue(client);
  const { mount } = await import('@/surface/composer');
  const element = document.createElement('div');
  document.body.append(element);
  await mount(element);
  return element;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  observers.length = 0;
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  hoisted.connect.mockReset();
  document.body.replaceChildren();
  delete document.documentElement.dataset.scheme;
});

describe('输入框用量入口', () => {
  it('连上本界面并跟随外观，按当前工作区与会话发问，把比例上报给平台', async () => {
    const client = fakeClient();
    const element = await mounted(client);

    expect(hoisted.connect).toHaveBeenCalledWith('context-usage');
    expect(document.documentElement.dataset.scheme).toBe('dark');
    await vi.waitFor(() =>
      expect(client.callControl).toHaveBeenCalledWith(CONTEXT_USAGE_METHOD, {
        workspaceId: 'w1',
        sessionId: 's1',
      }),
    );
    await vi.waitFor(() =>
      expect(client.report).toHaveBeenCalledWith(expect.objectContaining({ progress: 0.25 })),
    );
    await vi.waitFor(() =>
      expect(element.querySelector('[data-context-usage-panel]')).not.toBeNull(),
    );
  });

  it('外观读不到时照常挂载，只是不跟随', async () => {
    const client = fakeClient({ appearance: () => Promise.reject(new Error('offline')) });
    const element = await mounted(client);

    expect(document.documentElement.dataset.scheme).toBeUndefined();
    await vi.waitFor(() =>
      expect(element.querySelector('[data-context-usage-panel]')).not.toBeNull(),
    );
  });

  it('拿不到工作区时一次都不发问', async () => {
    const client = fakeClient({ workspace: { workspace: { id: 7 } } });
    const element = await mounted(client);

    // 至少轮询两轮（首轮立即、次轮按间隔）之后才下结论。
    await vi.waitFor(
      () =>
        expect(
          client.call.mock.calls.filter(([method]) => method === 'workspace.current').length,
        ).toBeGreaterThanOrEqual(2),
      { timeout: 3_000 },
    );
    expect(client.callControl).not.toHaveBeenCalled();
    expect(element.querySelector('[data-context-usage-state="loading"]')).not.toBeNull();
  });

  it('读失败时落到告警态，上报里不带比例', async () => {
    const client = fakeClient({ read: () => Promise.reject(new Error('boom')) });
    const element = await mounted(client);

    await vi.waitFor(() =>
      expect(element.querySelector('[data-context-usage-state="failed"]')).not.toBeNull(),
    );
    const reports = client.report.mock.calls.map(([summary]) => summary);
    expect(reports.length).toBeGreaterThan(0);
    expect(reports.every((summary) => !('progress' in summary))).toBe(true);
  });

  it('浮层收起再展开的那一下重取一次，收起那一下不取', async () => {
    const client = fakeClient();
    await mounted(client);
    await vi.waitFor(() => expect(client.callControl).toHaveBeenCalledTimes(1));

    setViewport(0);
    expect(client.callControl).toHaveBeenCalledTimes(1);

    setViewport(1024);
    await vi.waitFor(() => expect(client.callControl).toHaveBeenCalledTimes(2));
  });

  it('只在看得见时上报高度', async () => {
    const client = fakeClient();
    await mounted(client);
    await vi.waitFor(() => expect(observers.length).toBeGreaterThan(0));
    const observe = observers.at(-1);
    const heightReports = () =>
      client.report.mock.calls.filter(([summary]) => 'height' in summary).length;

    Object.defineProperty(window, 'innerWidth', { value: 0, configurable: true });
    observe?.();
    expect(heightReports()).toBe(0);

    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
    observe?.();
    expect(client.report).toHaveBeenCalledWith({ height: expect.any(Number) });
  });

  it('入口脚本挂载失败时在根节点上标出失败态', async () => {
    vi.resetModules();
    hoisted.connect.mockRejectedValue(new Error('no host'));
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);

    await import('@/surface/composer');

    await vi.waitFor(() => expect(root.dataset.surfaceState).toBe('failed'));
  });

  it('入口脚本找得到根节点时直接挂上去', async () => {
    vi.resetModules();
    hoisted.connect.mockResolvedValue(fakeClient());
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);

    await import('@/surface/composer');

    await vi.waitFor(() => expect(root.querySelector('.usage-root')).not.toBeNull());
    expect(root.dataset.surfaceState).toBeUndefined();
  });
});
