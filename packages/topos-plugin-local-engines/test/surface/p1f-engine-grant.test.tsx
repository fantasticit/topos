/**
 * P1-f：输入框底部的恢复行改为**跟随引擎选择**（草稿答复里的 `engine`），只在恢复态出现，按引擎
 * 取检查结论；恢复态时请平台禁用发送（草稿保留），离开恢复态即放开。收件人不再触发这一行。
 * 断言只看类别值、动作标识与平台调用（data 属性与调用参数），不看文案。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GrantBand } from '@/surface/entries/grant.js';

afterEach(cleanup);

const CODEX = { engineId: 'codex', ref: 'codex:示例模型' };

function fixture(options: {
  check?: Record<string, unknown>;
  checkId?: string;
  modelMenu?: boolean;
  engine?: { engineId: string; ref: string } | null;
  recipient?: { id: string; label: string };
  authorize?: (requests: unknown) => Promise<unknown>;
  checkResult?: Record<string, unknown>;
  /** `local-engines.usage-limit` 的答复（用量上限登记）。 */
  limit?: Record<string, unknown> | null;
}) {
  const checkId = options.checkId ?? 'engine:codex';
  let checks =
    options.check === undefined ? [] : [{ profileId: checkId, checkedAt: 1, ...options.check }];
  const callControl = vi.fn(async (method: string, params?: unknown): Promise<unknown> => {
    if (method === 'local-engines.list') {
      return { profiles: [], checks };
    }
    if (method === 'local-engines.usage-limit') {
      return { limit: options.limit ?? null };
    }
    if (method === 'local-engines.check') {
      const next = options.checkResult ?? { state: 'ready' };
      const id = (params as { id?: string } | undefined)?.id ?? checkId;
      checks = [{ profileId: id, checkedAt: 2, ...next }];
      return next;
    }
    return {};
  });
  const call = vi.fn(async (method: string, input?: unknown): Promise<unknown> => {
    if (method === 'composer.draft') {
      return {
        addressed: true,
        modelMenu: options.modelMenu ?? true,
        engine: options.engine === undefined ? CODEX : options.engine,
        ...(options.recipient === undefined ? {} : { recipient: options.recipient }),
      };
    }
    if (method === 'process-grants.authorize') {
      return (options.authorize ?? (async () => ({ authorized: true })))(input);
    }
    return { accepted: true };
  });
  const client = { callControl, call, subscribe: () => () => {}, report: vi.fn(async () => {}) };
  const view = render(<GrantBand client={client as never} root={document.createElement('div')} />);
  const row = () => view.container.querySelector('[data-external-grant]');
  const actions = () =>
    [...view.container.querySelectorAll('[data-external-grant-action]')].map((node) =>
      node.getAttribute('data-external-grant-action'),
    );
  const holds = () =>
    call.mock.calls
      .filter(([method]) => method === 'composer.holdSend')
      .map(([, input]) => (input as { held: boolean }).held);
  const checked = () =>
    callControl.mock.calls.filter(([method]) => method === 'local-engines.check');
  return { view, row, actions, call, callControl, holds, checked };
}

async function settled(f: ReturnType<typeof fixture>) {
  await waitFor(() =>
    expect(f.callControl.mock.calls.some(([method]) => method === 'local-engines.list')).toBe(true),
  );
  await waitFor(() => expect(f.holds().length).toBeGreaterThan(0));
}

it.each([
  [
    { state: 'not-installed', cause: 'program-missing' },
    'not-installed',
    ['recheck', 'choose-model'],
  ],
  [
    { state: 'incompatible', cause: 'capability-missing' },
    'incompatible',
    ['recheck', 'choose-model'],
  ],
  [{ state: 'not-authenticated', cause: 'signed-out' }, 'signed-out', ['login', 'choose-model']],
  [
    { state: 'permission-required', cause: 'program-changed' },
    'program-changed',
    ['reauthorize', 'choose-model'],
  ],
  [
    { state: 'permission-required', cause: 'grant-missing' },
    'grant-missing',
    ['use-local-account'],
  ],
  [{ state: 'check-failed', cause: 'transport' }, 'check-failed', ['recheck', 'open-settings']],
] as const)('引擎结论 %j → 恢复 %s、动作 %j，并请平台禁用发送', async (check, kind, actions) => {
  const f = fixture({ check });
  await waitFor(() => expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe(kind));
  expect(f.actions()).toEqual(actions);
  await waitFor(() => expect(f.holds().at(-1)).toBe(true));
});

it.each([[{ state: 'ready' }], [{ state: 'auth-unknown' }]])(
  '就绪态（%j）一行都不画，发送照常',
  async (check) => {
    const f = fixture({ check });
    await settled(f);
    expect(f.row()).toBeNull();
    expect(f.holds()).not.toContain(true);
  },
);

it('Claude Code 引擎按它自己的结论取，重新授权时请求的是它的程序', async () => {
  const authorize = vi.fn(async (_input: unknown) => ({ authorized: true }));
  const f = fixture({
    engine: { engineId: 'claude-cli', ref: 'claude-cli:示例模型' },
    checkId: 'engine:claude-cli',
    check: { state: 'permission-required', cause: 'program-changed' },
    authorize,
  });
  await waitFor(() =>
    expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('program-changed'),
  );
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="reauthorize"]')!);
  await waitFor(() => expect(f.row()).toBeNull());
  const requests = (authorize.mock.calls[0]?.[0] as { requests: { executableId: string }[] })
    .requests;
  expect(requests.map((one) => one.executableId)).toContain('claude');
  expect(f.checked().at(-1)?.[1]).toEqual({ id: 'engine:claude-cli' });
  await waitFor(() => expect(f.holds().at(-1)).toBe(false));
});

it('这款引擎还没有结论时自动检测一次，结论是恢复态就出现恢复行', async () => {
  const f = fixture({ checkResult: { state: 'not-installed', cause: 'program-missing' } });
  await waitFor(() => expect(f.checked()).toHaveLength(1));
  expect(f.checked()[0]?.[1]).toEqual({ id: 'engine:codex' });
  await waitFor(() =>
    expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('not-installed'),
  );
});

it('就绪结论不再自动检测', async () => {
  const f = fixture({ check: { state: 'ready' } });
  await settled(f);
  expect(f.checked()).toHaveLength(0);
});

it.each([
  ['没选本插件的引擎', { engine: null }],
  ['只有旧草稿里的收件人', { engine: null, recipient: { id: 'codex', label: '示例运行时' } }],
  ['不认识的引擎', { engine: { engineId: '示例引擎乙', ref: '示例' } }],
])('%s：不画恢复行、不检测、不禁用发送', async (_name, options) => {
  const f = fixture({ ...options, check: { state: 'not-installed' } });
  await waitFor(() =>
    expect(f.call.mock.calls.some(([method]) => method === 'composer.draft')).toBe(true),
  );
  await waitFor(() => expect(f.holds().length).toBeGreaterThan(0));
  expect(f.row()).toBeNull();
  expect(f.checked()).toHaveLength(0);
  expect(f.holds()).not.toContain(true);
});

it('此刻没有可打开的模型菜单时不摆「选择其他模型」', async () => {
  const f = fixture({ check: { state: 'not-installed' }, modelMenu: false });
  await waitFor(() =>
    expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('not-installed'),
  );
  expect(f.actions()).toEqual(['recheck']);
});

it('选择其他模型只请平台打开输入框的模型菜单', async () => {
  const f = fixture({ check: { state: 'not-authenticated' } });
  await waitFor(() => expect(f.row()).not.toBeNull());
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="choose-model"]')!);
  await waitFor(() =>
    expect(f.call.mock.calls.some(([method]) => method === 'composer.openModelMenu')).toBe(true),
  );
});

it('重新检测只检查，不申请授权', async () => {
  const f = fixture({
    check: { state: 'not-installed' },
    checkResult: { state: 'not-installed' },
  });
  await waitFor(() => expect(f.row()).not.toBeNull());
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="recheck"]')!);
  await waitFor(() => expect(f.checked()).toHaveLength(1));
  expect(f.call.mock.calls.some(([method]) => method === 'process-grants.authorize')).toBe(false);
});

it('使用本机账号时按命令名找不到程序 → 未安装，不调用检查', async () => {
  const f = fixture({
    check: { state: 'permission-required', cause: 'grant-missing' },
    authorize: async () => {
      throw Object.assign(new Error('示例'), { code: 'PROCESS_EXECUTABLE_NOT_FOUND' });
    },
  });
  await waitFor(() => expect(f.row()).not.toBeNull());
  fireEvent.click(
    f.view.container.querySelector('[data-external-grant-action="use-local-account"]')!,
  );
  await waitFor(() =>
    expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('not-installed'),
  );
  expect(f.checked()).toHaveLength(0);
});

it('使用本机账号：一次申请检查与登录两份请求；用户取消时不检查，恢复行与发送禁用原样保留', async () => {
  const authorize = vi.fn(async (_input: unknown) => ({ authorized: false }));
  const f = fixture({ check: { state: 'permission-required', cause: 'grant-missing' }, authorize });
  await waitFor(() => expect(f.row()).not.toBeNull());
  fireEvent.click(
    f.view.container.querySelector('[data-external-grant-action="use-local-account"]')!,
  );
  await waitFor(() => expect(authorize).toHaveBeenCalledTimes(1));
  const requests = (authorize.mock.calls[0]?.[0] as { requests: { requestId: string }[] }).requests;
  expect(requests.map((one) => one.requestId)).toEqual([
    'local-engines-check',
    'local-engines-login',
  ]);
  await waitFor(() => expect(f.view.container.querySelector('[aria-busy="true"]')).toBeNull());
  expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('grant-missing');
  expect(f.checked()).toHaveLength(0);
  expect(f.holds().at(-1)).toBe(true);
});

it('登录：恢复行里代跑登录，成功后检测，恢复行消失、发送放开', async () => {
  let started = false;
  const f = fixture({ check: { state: 'not-authenticated', cause: 'signed-out' } });
  const base = f.callControl.getMockImplementation()!;
  f.callControl.mockImplementation(async (method: string, params?: unknown) => {
    if (method === 'local-engines.login.start') {
      started = true;
      return { phase: 'waiting' };
    }
    if (method === 'local-engines.login.status') {
      return { phase: started ? 'succeeded' : 'idle' };
    }
    return base(method, params);
  });
  await waitFor(() => expect(f.actions()).toEqual(['login', 'choose-model']));
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="login"]')!);
  await waitFor(() =>
    expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('login-waiting'),
  );
  expect(f.actions()).toEqual(['cancel-login', 'choose-model']);
  await waitFor(() => expect(f.row()).toBeNull(), { timeout: 3000 });
  expect(f.checked().at(-1)?.[1]).toEqual({ id: 'engine:codex' });
  await waitFor(() => expect(f.holds().at(-1)).toBe(false));
});

it('检查失败时「打开本机编程助手设置」请平台打开本插件的设置目标', async () => {
  const f = fixture({ check: { state: 'check-failed', cause: 'transport' } });
  f.call.mockImplementation(async (method: string): Promise<unknown> => {
    if (method === 'composer.draft') {
      return { addressed: true, modelMenu: true, engine: CODEX };
    }
    if (method === 'navigation.targets') {
      return { targets: { 'local-engines-settings': 'handle-1' } };
    }
    return { accepted: true };
  });
  await waitFor(() => expect(f.actions()).toContain('open-settings'));
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="open-settings"]')!);
  await waitFor(() =>
    expect(f.call).toHaveBeenCalledWith('navigation.open', { handle: 'handle-1' }),
  );
});

it('读取结论失败时不冒充恢复态，也不禁用发送', async () => {
  const f = fixture({ check: { state: 'not-installed' } });
  f.callControl.mockRejectedValue(
    Object.assign(new Error('示例'), { code: 'PLUGIN_CONTROL_UNAVAILABLE' }),
  );
  fireEvent.focus(window);
  await waitFor(() => expect(f.row()).toBeNull());
  await waitFor(() => expect(f.holds().at(-1)).toBe(false));
});

describe('用量上限（C4-1）', () => {
  const NOW = Date.UTC(2026, 11, 5, 4, 0);
  afterEach(() => vi.useRealTimers());

  it('就绪的引擎上一轮撞了上限：出现恢复行，只摆「选择其他模型」，不标尚未发送、不禁用发送', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const f = fixture({
      check: { state: 'ready' },
      limit: { recordedAt: NOW, resetsAt: NOW + 3_600_000 },
    });
    await waitFor(() =>
      expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('usage-limit'),
    );
    expect(f.actions()).toEqual(['choose-model']);
    expect(f.view.container.querySelector('[data-external-grant-pending]')).toBeNull();
    expect(f.holds()).not.toContain(true);
  });

  it('阻断态优先：未授权时仍是授权恢复行，不说上限', async () => {
    const f = fixture({
      check: { state: 'permission-required', cause: 'grant-missing' },
      limit: { recordedAt: 1 },
    });
    await waitFor(() =>
      expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('grant-missing'),
    );
    expect(f.view.container.querySelector('[data-external-grant-pending]')).not.toBeNull();
  });

  it('到达重置时刻自动收起，不等再读', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW });
    const f = fixture({
      check: { state: 'ready' },
      limit: { recordedAt: NOW, resetsAt: NOW + 60_000 },
    });
    await vi.waitFor(() =>
      expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('usage-limit'),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(f.row()).toBeNull();
  });

  it('已过重置时刻的登记不出现', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const f = fixture({
      check: { state: 'ready' },
      limit: { recordedAt: NOW - 10, resetsAt: NOW - 1 },
    });
    await settled(f);
    expect(f.row()).toBeNull();
  });
});
