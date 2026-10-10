/**
 * **上一次的检查结论，重新打开这一页还在。**
 *
 * 现场：用户点了检查、结论是通过；第二次打开「插件 → Agent 运行时」，两张卡又都写着
 * 「未检查」。结论从前只活在 `ProfileCard` 的 `useState` 里——组件一卸载就没了。
 *
 * 「这个命令行程序在本机装没装、登没登录」是一件**会过期**的事实，所以这里守的不只是
 * "结论还在"，还有"结论说得出它是什么时候得出的"：只报状态词不报时刻，等于替用户断言
 * 「现在就是这样」；而一次检查要拉起若干子进程，进一次页面自动跑一遍并不划算。
 *
 * 判据全是结构与数据，不断言文案：状态那一格的 `data-tone`、观测时刻那一格的
 * `data-checked-at`（没有记录时**整格不渲染**）。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { ExternalAgentCenter } from '@/surface/ui/ExternalAgentCenter.js';
import { createExternalAgentPort } from '@/surface/data/port.js';
import { bridgeClient, type HostBridge } from '@test/surface/support/bridge-client.js';

afterEach(cleanup);

const CHECKED_AT = 1_760_000_000_000;
const CONTROL_OWNER = '@fixture/external-agent';
const profile = { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true };

function fixture(checks: readonly unknown[]) {
  const call = vi.fn(async (method: string, params?: unknown) => {
    if (method === 'plugin.list') {
      return [
        {
          id: CONTROL_OWNER,
          controls: ['external-agent.list', 'external-agent.upsert', 'external-agent.check'],
        },
      ];
    }
    if (method === 'plugin.call') {
      const request = params as { readonly method: string };
      if (request.method === 'external-agent.list') {
        return { profiles: [profile], checks };
      }
      return request.method === 'external-agent.check'
        ? { profileId: 'codex', state: 'ready', version: '0.58.0', checkedAt: CHECKED_AT }
        : { state: 'ready' };
    }
    throw new Error(`非预期调用：${method}`);
  });
  return { call, port: createExternalAgentPort(bridgeClient({ call } as unknown as HostBridge))! };
}

function timeCell(): Element | null {
  return document.querySelector('[data-checked-at]');
}

it('修改模型并保存后撤下旧观测，重新检查才显示新结果', async () => {
  const { port, call } = fixture([{ profileId: 'codex', state: 'ready', checkedAt: CHECKED_AT }]);
  render(<ExternalAgentCenter port={port} />);
  await waitFor(() => expect(timeCell()).not.toBeNull());
  await userEvent.type(screen.getByLabelText('Codex 模型'), 'new-model');
  expect(timeCell()).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '保存 Codex 配置' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '保存 Codex 配置' })).toHaveProperty(
      'disabled',
      true,
    ),
  );
  expect(call).toHaveBeenCalledWith('plugin.call', {
    pluginId: CONTROL_OWNER,
    method: 'external-agent.upsert',
    params: { profile: { ...profile, model: 'new-model' } },
  });
  expect(timeCell()).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '检查 Codex 状态' }));
  await waitFor(() => expect(timeCell()?.getAttribute('data-checked-at')).toBe(String(CHECKED_AT)));
});

it('打开这一页时直接摆出上一次的检查结论与观测时刻', async () => {
  const { port } = fixture([
    { profileId: 'codex', state: 'ready', version: '0.58.0', checkedAt: CHECKED_AT },
  ]);

  render(<ExternalAgentCenter port={port} />);

  await waitFor(() => expect(timeCell()).not.toBeNull());
  expect(timeCell()?.getAttribute('data-checked-at')).toBe(String(CHECKED_AT));
  expect(document.querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('success');
});

it('从来没查过时不摆那一格，也不留空位', async () => {
  const { port } = fixture([]);

  render(<ExternalAgentCenter port={port} />);

  await screen.findByLabelText('Codex 程序路径');
  expect(timeCell()).toBeNull();
  expect(document.querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('muted');
});

it('别的档案的结论不会挂到这张卡上', async () => {
  const { port } = fixture([
    { profileId: 'gemini', state: 'ready', version: '0.9.1', checkedAt: CHECKED_AT },
  ]);

  render(<ExternalAgentCenter port={port} />);

  await screen.findByLabelText('Codex 程序路径');
  expect(timeCell()).toBeNull();
});

it('当场检查一次之后，结论与时刻立刻显示出来', async () => {
  const { port } = fixture([]);
  render(<ExternalAgentCenter port={port} />);
  await screen.findByLabelText('Codex 程序路径');

  await userEvent.click(screen.getByRole('button', { name: '检查 Codex 状态' }));

  await waitFor(() => expect(timeCell()).not.toBeNull());
  expect(timeCell()?.getAttribute('data-checked-at')).toBe(String(CHECKED_AT));
});

/**
 * 程序路径一改，上一次那条结论说的就是另一个程序了——界面必须立刻停止用它描述现状，
 * 而不是等下一次检查把它顶掉。
 */
it('改了程序路径就撤下旧结论', async () => {
  const { port } = fixture([
    { profileId: 'codex', state: 'ready', version: '0.58.0', checkedAt: CHECKED_AT },
  ]);
  render(<ExternalAgentCenter port={port} />);
  await waitFor(() => expect(timeCell()).not.toBeNull());

  await userEvent.type(await screen.findByLabelText('Codex 程序路径'), '-nightly');

  await waitFor(() => expect(timeCell()).toBeNull());
});
