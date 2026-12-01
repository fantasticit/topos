/**
 * 授权行读出收件人的检查结论，按「状态 + 类别」给出对应的恢复：未安装、版本不兼容、登录失效
 * 给「重新检测 / 选择其他模型」，程序更新给「重新授权本机程序」，从未授权沿用「授权运行」，
 * 其余保留为检查失败。断言只看类别值与动作标识（data 属性），不看文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { GrantBand } from '@/surface/entries/grant.js';

afterEach(cleanup);

const PROFILE = {
  id: 'rt',
  name: '示例运行时',
  provider: 'codex',
  command: 'codex',
  enabled: true,
};

function fixture(options: {
  check?: Record<string, unknown>;
  modelMenu?: boolean;
  authorize?: (requests: unknown) => Promise<unknown>;
  checkResult?: Record<string, unknown>;
}) {
  let checks =
    options.check === undefined ? [] : [{ profileId: 'rt', checkedAt: 1, ...options.check }];
  const callControl = vi.fn(async (method: string): Promise<unknown> => {
    if (method === 'external-agent.list') {
      return { profiles: [PROFILE], checks };
    }
    if (method === 'external-agent.check') {
      const next = options.checkResult ?? { state: 'ready' };
      checks = [{ profileId: 'rt', checkedAt: 2, ...next }];
      return next;
    }
    return {};
  });
  const call = vi.fn(async (method: string, input?: unknown): Promise<unknown> => {
    if (method === 'composer.draft') {
      return {
        addressed: true,
        recipient: { id: 'rt', label: '示例运行时' },
        modelMenu: options.modelMenu ?? true,
      };
    }
    if (method === 'process-grants.authorize') {
      return (options.authorize ?? (async () => ({ authorized: true })))(input);
    }
    if (method === 'composer.openModelMenu') {
      return { accepted: true };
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
  return { view, row, actions, call, callControl };
}

async function recoveryOf(f: ReturnType<typeof fixture>) {
  await waitFor(() =>
    expect(['ready', 'problem']).toContain(f.row()?.getAttribute('data-external-grant-state')),
  );
  return f.row()?.getAttribute('data-external-grant-recovery') ?? null;
}

it.each([
  [{ state: 'not-installed', cause: 'program-missing' }, 'missing', ['recheck', 'choose-model']],
  [{ state: 'incompatible', cause: 'capability-missing' }, 'version', ['recheck', 'choose-model']],
  [{ state: 'not-authenticated', cause: 'signed-out' }, 'signed-out', ['recheck', 'choose-model']],
  [
    { state: 'permission-required', cause: 'program-changed' },
    'program-changed',
    ['reauthorize', 'choose-model'],
  ],
  [{ state: 'permission-required', cause: 'grant-missing' }, 'grant-required', ['authorize-run']],
  [{ state: 'permission-required' }, 'grant-required', ['authorize-run']],
  [{ state: 'check-failed', cause: 'transport' }, 'check-failed', []],
  [
    { state: 'check-failed', cause: 'platform-denied', reason: 'plugin-inactive' },
    'check-failed',
    [],
  ],
] as const)('结论 %j → 恢复 %s，动作 %j', async (check, kind, actions) => {
  const f = fixture({ check });
  expect(await recoveryOf(f)).toBe(kind);
  expect(f.row()?.getAttribute('data-external-grant-state')).toBe('problem');
  expect(f.actions()).toEqual(actions);
});

it.each([[{ state: 'ready' }], [{ state: 'auth-unknown' }], [undefined]])(
  '可用、待验证或没查过（%j）时照常显示授权说明',
  async (check) => {
    const f = fixture(check === undefined ? {} : { check });
    expect(await recoveryOf(f)).toBeNull();
    expect(f.row()?.getAttribute('data-external-grant-state')).toBe('ready');
  },
);

it('此刻没有可打开的模型菜单时不摆「选择其他模型」，不留死按钮', async () => {
  const f = fixture({ check: { state: 'not-installed' }, modelMenu: false });
  expect(await recoveryOf(f)).toBe('missing');
  expect(f.actions()).toEqual(['recheck']);
});

it('选择其他模型只请平台打开输入框的模型菜单', async () => {
  const f = fixture({ check: { state: 'not-authenticated' } });
  await recoveryOf(f);
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="choose-model"]')!);
  await waitFor(() =>
    expect(f.call.mock.calls.some(([method]) => method === 'composer.openModelMenu')).toBe(true),
  );
});

it('重新授权本机程序一次请求检查与运行两份授权，确认后重新检测并恢复', async () => {
  const authorize = vi.fn(async () => ({ authorized: true }));
  const f = fixture({
    check: { state: 'permission-required', cause: 'program-changed' },
    authorize,
  });
  await recoveryOf(f);
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="reauthorize"]')!);
  await waitFor(() => expect(f.row()?.getAttribute('data-external-grant-state')).toBe('ready'));
  expect(authorize).toHaveBeenCalledOnce();
  const requests = (
    authorize.mock.calls[0] as unknown as [{ requests: { requestId: string }[] }]
  )[0].requests;
  expect(new Set(requests.map((one) => one.requestId))).toEqual(
    new Set(['external-profile-check', 'external-task-runtime']),
  );
  expect(f.callControl.mock.calls.some(([method]) => method === 'external-agent.check')).toBe(true);
});

it('重新检测时按命令名找不到程序 → 显示未安装，不调用检查', async () => {
  const f = fixture({
    check: { state: 'not-authenticated' },
    authorize: async () => {
      throw Object.assign(new Error('示例'), { code: 'PROCESS_EXECUTABLE_NOT_FOUND' });
    },
  });
  await recoveryOf(f);
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="recheck"]')!);
  await waitFor(() =>
    expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('missing'),
  );
  expect(f.callControl.mock.calls.some(([method]) => method === 'external-agent.check')).toBe(
    false,
  );
});

it('用户取消授权时不检查，提示原样保留', async () => {
  const f = fixture({
    check: { state: 'not-installed' },
    authorize: async () => ({ authorized: false }),
  });
  await recoveryOf(f);
  fireEvent.click(f.view.container.querySelector('[data-external-grant-action="recheck"]')!);
  await waitFor(() =>
    expect(f.call.mock.calls.some(([method]) => method === 'process-grants.authorize')).toBe(true),
  );
  expect(f.row()?.getAttribute('data-external-grant-recovery')).toBe('missing');
  expect(f.callControl.mock.calls.some(([method]) => method === 'external-agent.check')).toBe(
    false,
  );
});

it('读取失败保留真实稳定码，不冒充四类', async () => {
  const f = fixture({});
  f.callControl.mockRejectedValueOnce(
    Object.assign(new Error('示例'), { code: 'PLUGIN_CONTROL_UNAVAILABLE' }),
  );
  fireEvent.focus(window);
  await waitFor(() =>
    expect(f.row()?.getAttribute('data-external-grant-error-code')).toBe(
      'PLUGIN_CONTROL_UNAVAILABLE',
    ),
  );
  expect(f.row()?.getAttribute('data-external-grant-recovery')).toBeNull();
});
