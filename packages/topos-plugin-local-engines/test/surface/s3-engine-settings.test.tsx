/**
 * 设置一节（切片 B）：每款一行，展示态只由判据表给出；进入视野自动检测；「使用本机账号」一次授权
 * 检查与登录两份请求；两款都待授权时「全部使用本机账号」一次申请；撤销先确认；行内代跑登录。
 * 断言只看数据属性、动作标识与平台调用，不看文案或颜色。登录进程是假的（只回进度），不跑真实命令。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  createLocalEnginesPort,
  LOCAL_ENGINES_CHECK_REQUEST_ID,
  LOCAL_ENGINES_LOGIN_REQUEST_ID,
} from '@/surface/data/port.js';
import { EXTERNAL_PROVIDER_ICONS } from '@/surface/shared/provider-brand-icons.js';
import { EngineSettings } from '@/surface/ui/EngineSettings.js';

afterEach(cleanup);

type Check = Readonly<Record<string, unknown>>;
type Phase = { phase: string; detail?: string };

/**
 * `checks`：每款检测交回的结论（按档案标识）；`grant` 后改为 `granted` 里那份。`login`：登录进度
 * 的脚本，`start` 交回第一项，此后每次 `status` 依次交回下一项（停在最后一项）。
 */
function fixture(options: {
  readonly checks: Readonly<Record<string, Check>>;
  readonly granted?: Readonly<Record<string, Check>>;
  readonly authorized?: boolean;
  readonly login?: readonly Phase[];
}) {
  let grants = false;
  let step = -1;
  const script = options.login ?? [{ phase: 'idle' }];
  const callControl = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
    const id = String(params?.['id']);
    if (method === 'local-engines.list') {
      return { profiles: [], checks: [] };
    }
    if (method === 'local-engines.check') {
      const result = (grants ? options.granted?.[id] : undefined) ?? options.checks[id];
      return { ...result, checkedAt: 9 };
    }
    if (method === 'local-engines.login.start') {
      step = 0;
      return script[0];
    }
    if (method === 'local-engines.login.status') {
      if (step < 0) {
        return { phase: 'idle' };
      }
      step = Math.min(step + 1, script.length - 1);
      return script[step];
    }
    if (method === 'local-engines.login.cancel') {
      step = -1;
      return { phase: 'cancelled' };
    }
    return {};
  });
  const call = vi.fn(async (method: string): Promise<unknown> => {
    if (method === 'process-grants.authorize') {
      grants = options.authorized !== false;
      return { authorized: grants };
    }
    if (method === 'process-grants.revoke') {
      grants = false;
      return { revoked: true };
    }
    return {};
  });
  const port = createLocalEnginesPort({ callControl, call });
  const view = render(<EngineSettings port={port} />);
  const row = (id: string) => view.container.querySelector(`[data-local-engine="${id}"]`);
  const display = (id: string) =>
    row(id)
      ?.querySelector('[data-local-engine-display]')
      ?.getAttribute('data-local-engine-display');
  const actions = (id: string) =>
    [...(row(id)?.querySelectorAll('[data-local-engine-action]') ?? [])].map((node) =>
      node.getAttribute('data-local-engine-action'),
    );
  const click = (id: string, action: string) =>
    fireEvent.click(row(id)!.querySelector(`[data-local-engine-action="${action}"]`)!);
  const useAll = () => view.container.querySelector('[data-local-engines-action="use-all"]');
  const checksOf = (id: string) =>
    callControl.mock.calls.filter(
      ([method, params]) => method === 'local-engines.check' && params?.['id'] === id,
    ).length;
  return { view, row, display, actions, click, useAll, checksOf, call, callControl };
}

const READY = { state: 'ready', version: '0.171.0' };
const WAITING = { state: 'permission-required', cause: 'grant-missing' };
const SIGNED_OUT = { state: 'not-authenticated', cause: 'signed-out' };

it('进入视野自动检测两款；展示态按各自结论，可用行只有检测与撤销、待授权行只有主按钮', async () => {
  const f = fixture({ checks: { 'engine:codex': READY, 'engine:claude-cli': WAITING } });
  await waitFor(() => expect(f.display('claude-cli')).toBe('grant-missing'));
  expect(f.display('codex')).toBe('ready');
  expect(f.checksOf('engine:codex')).toBe(1);
  expect(f.checksOf('engine:claude-cli')).toBe(1);
  expect(f.actions('codex')).toEqual(['recheck', 'revoke']);
  expect(f.actions('claude-cli')).toEqual(['use-local-account']);
  expect(f.useAll()).toBeNull();
});

it('使用本机账号：一次申请检查与登录两份请求，确认后检查这一款', async () => {
  const f = fixture({
    checks: { 'engine:codex': READY, 'engine:claude-cli': WAITING },
    granted: { 'engine:claude-cli': READY },
  });
  await waitFor(() => expect(f.actions('claude-cli')).toEqual(['use-local-account']));
  f.click('claude-cli', 'use-local-account');
  await waitFor(() => expect(f.display('claude-cli')).toBe('ready'));
  expect(f.call.mock.calls).toEqual([
    [
      'process-grants.authorize',
      {
        requests: [
          { requestId: LOCAL_ENGINES_CHECK_REQUEST_ID, executableId: 'claude', command: 'claude' },
          { requestId: LOCAL_ENGINES_LOGIN_REQUEST_ID, executableId: 'claude', command: 'claude' },
        ],
      },
    ],
  ]);
  expect(f.checksOf('engine:claude-cli')).toBe(2);
});

it('授权弹窗里取消：不检测、行不变', async () => {
  const f = fixture({
    checks: { 'engine:codex': READY, 'engine:claude-cli': WAITING },
    authorized: false,
  });
  await waitFor(() => expect(f.actions('claude-cli')).toEqual(['use-local-account']));
  f.click('claude-cli', 'use-local-account');
  await waitFor(() => expect(f.call).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(f.row('claude-cli')?.querySelector('[aria-busy="true"]')).toBeNull());
  expect(f.checksOf('engine:claude-cli')).toBe(1);
  expect(f.display('claude-cli')).toBe('grant-missing');
});

it('两款都待授权才出现「全部使用本机账号」；一次申请四份请求，随后两款各自检测', async () => {
  const f = fixture({
    checks: { 'engine:codex': WAITING, 'engine:claude-cli': WAITING },
    granted: { 'engine:codex': READY, 'engine:claude-cli': SIGNED_OUT },
  });
  await waitFor(() => expect(f.useAll()).not.toBeNull());
  fireEvent.click(f.useAll()!);
  await waitFor(() => expect(f.display('claude-cli')).toBe('signed-out'));
  expect(f.display('codex')).toBe('ready');
  expect(f.call).toHaveBeenCalledTimes(1);
  const [, params] = f.call.mock.calls[0] as unknown as [
    string,
    { requests: { executableId: string }[] },
  ];
  expect(params.requests.map((request) => request.executableId)).toEqual([
    'codex',
    'codex',
    'claude',
    'claude',
  ]);
  expect(f.useAll()).toBeNull();
});

it('撤销授权先确认：取消什么也不撤；确认撤两份请求并重新检测', async () => {
  const f = fixture({
    checks: { 'engine:codex': WAITING, 'engine:claude-cli': WAITING },
    granted: { 'engine:codex': READY, 'engine:claude-cli': READY },
  });
  await waitFor(() => expect(f.useAll()).not.toBeNull());
  fireEvent.click(f.useAll()!);
  await waitFor(() => expect(f.actions('codex')).toContain('revoke'));
  const dialog = (part: string) =>
    document.querySelector<HTMLElement>(`[data-local-engine-revoke="${part}"]`);

  f.click('codex', 'revoke');
  await waitFor(() => expect(dialog('cancel')).not.toBeNull());
  fireEvent.click(dialog('cancel')!);
  expect(f.call.mock.calls.filter(([method]) => method === 'process-grants.revoke')).toEqual([]);

  f.click('codex', 'revoke');
  await waitFor(() => expect(dialog('confirm')).not.toBeNull());
  fireEvent.click(dialog('confirm')!);
  await waitFor(() => expect(f.display('codex')).toBe('grant-missing'));
  expect(f.call.mock.calls.filter(([method]) => method === 'process-grants.revoke')).toEqual([
    [
      'process-grants.revoke',
      {
        requests: [
          { requestId: LOCAL_ENGINES_CHECK_REQUEST_ID, executableId: 'codex' },
          { requestId: LOCAL_ENGINES_LOGIN_REQUEST_ID, executableId: 'codex' },
        ],
      },
    ],
  ]);
  expect(f.display('claude-cli')).toBe('ready');
});

it('撤销完成后焦点回到这一行重渲后的「使用本机账号」', async () => {
  const f = fixture({
    checks: { 'engine:codex': WAITING, 'engine:claude-cli': READY },
    granted: { 'engine:codex': READY },
  });
  await waitFor(() => expect(f.actions('codex')).toEqual(['use-local-account']));
  f.click('codex', 'use-local-account');
  await waitFor(() => expect(f.actions('codex')).toContain('revoke'));
  f.click('codex', 'revoke');
  const confirm = () => document.querySelector<HTMLElement>('[data-local-engine-revoke="confirm"]');
  await waitFor(() => expect(confirm()).not.toBeNull());
  fireEvent.click(confirm()!);
  await waitFor(() => expect(f.display('codex')).toBe('grant-missing'));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      f.row('codex')?.querySelector('[data-local-engine-action="use-local-account"]'),
    ),
  );
});

it('登录：等程序给出登录页才进等待态；登录成功后检测，这一行变为可用', async () => {
  const f = fixture({
    checks: { 'engine:codex': READY, 'engine:claude-cli': SIGNED_OUT },
    granted: { 'engine:claude-cli': READY },
    login: [{ phase: 'starting' }, { phase: 'waiting' }, { phase: 'succeeded' }],
  });
  await waitFor(() => expect(f.actions('claude-cli')).toEqual(['login', 'recheck']));
  f.click('claude-cli', 'login');
  await waitFor(() => expect(f.display('claude-cli')).toBe('login-waiting'), { timeout: 3000 });
  expect(f.actions('claude-cli')).toEqual(['cancel-login']);
  await waitFor(() => expect(f.display('claude-cli')).toBe('ready'), { timeout: 3000 });
  expect(f.callControl).toHaveBeenCalledWith('local-engines.login.start', {
    id: 'engine:claude-cli',
  });
});

it('登录失败：留在失败态并摆出程序原文；取消等待回到尚未登录', async () => {
  const failed = fixture({
    checks: { 'engine:codex': READY, 'engine:claude-cli': SIGNED_OUT },
    login: [{ phase: 'waiting' }, { phase: 'failed', detail: 'status 401' }],
  });
  await waitFor(() => expect(failed.actions('claude-cli')).toContain('login'));
  failed.click('claude-cli', 'login');
  await waitFor(() => expect(failed.display('claude-cli')).toBe('login-failed'), {
    timeout: 3000,
  });
  expect(failed.row('claude-cli')?.querySelector('[data-local-engine-reason]')).not.toBeNull();
  cleanup();

  const cancelled = fixture({
    checks: { 'engine:codex': READY, 'engine:claude-cli': SIGNED_OUT },
    login: [{ phase: 'waiting' }],
  });
  await waitFor(() => expect(cancelled.actions('claude-cli')).toContain('login'));
  cancelled.click('claude-cli', 'login');
  await waitFor(() => expect(cancelled.display('claude-cli')).toBe('login-waiting'));
  cancelled.click('claude-cli', 'cancel-login');
  await waitFor(() => expect(cancelled.display('claude-cli')).toBe('signed-out'));
  expect(cancelled.callControl).toHaveBeenCalledWith('local-engines.login.cancel', {
    id: 'engine:claude-cli',
  });
});

it('重新检测只检查，不申请授权', async () => {
  const f = fixture({
    checks: { 'engine:codex': { state: 'not-installed' }, 'engine:claude-cli': READY },
  });
  await waitFor(() => expect(f.display('codex')).toBe('not-installed'));
  f.click('codex', 'recheck');
  await waitFor(() => expect(f.checksOf('engine:codex')).toBe(2));
  expect(f.call).not.toHaveBeenCalled();
});

it('原因行只在有原因的失败态出现', async () => {
  const f = fixture({
    checks: {
      'engine:codex': { state: 'check-failed', detail: 'boom', detailSource: 'program' },
      'engine:claude-cli': { ...SIGNED_OUT, detail: 'not logged in' },
    },
  });
  await waitFor(() => expect(f.display('codex')).toBe('check-failed'));
  expect(f.row('codex')?.querySelector('[data-local-engine-reason]')).not.toBeNull();
  expect(f.row('claude-cli')?.querySelector('[data-local-engine-reason]')).toBeNull();
});

it('界面里的品牌图标与清单声明的品牌图标逐字相同', () => {
  const manifest = JSON.parse(readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'))
    .toposPlugin as { declares: { brandIcons: { id: string; src: string }[] } };
  for (const [id, src] of Object.entries(EXTERNAL_PROVIDER_ICONS)) {
    expect(manifest.declares.brandIcons.find((icon) => icon.id === id)?.src).toBe(src);
  }
});
