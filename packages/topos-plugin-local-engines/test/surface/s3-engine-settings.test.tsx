/**
 * 设置页（初稿 v1）：一张卡片两行，按引擎取已落盘的结论；「重新检测」只检查不弹授权，需要程序授权
 * 时才多一个「授权运行」，它申请的是列模型与检查所用的那份请求，确认后再检查。
 * 断言只看数据属性、动作标识与平台调用，不看文案或颜色。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createLocalEnginesPort, LOCAL_ENGINES_CHECK_REQUEST_ID } from '@/surface/data/port.js';
import { EXTERNAL_PROVIDER_ICONS } from '@/surface/shared/provider-brand-icons.js';
import { EngineSettings } from '@/surface/ui/EngineSettings.js';

afterEach(cleanup);

function fixture(checks: readonly Record<string, unknown>[], next = { state: 'ready' }) {
  const callControl = vi.fn(async (method: string): Promise<unknown> => {
    if (method === 'local-engines.list') {
      return { profiles: [], checks };
    }
    if (method === 'local-engines.check') {
      return { ...next, checkedAt: 9 };
    }
    return {};
  });
  const call = vi.fn(async (): Promise<unknown> => ({ authorized: true }));
  const port = createLocalEnginesPort({ callControl, call });
  const view = render(<EngineSettings port={port} />);
  const row = (id: string) => view.container.querySelector(`[data-local-engine="${id}"]`);
  const actions = (id: string) =>
    [...(row(id)?.querySelectorAll('[data-local-engine-action]') ?? [])].map((node) =>
      node.getAttribute('data-local-engine-action'),
    );
  return { view, row, actions, call, callControl };
}

it('两款引擎各一行；按各自结论给状态，需要程序授权的那行才有「授权运行」', async () => {
  const f = fixture([
    { profileId: 'engine:codex', state: 'ready', version: '0.171.0', checkedAt: 1 },
    { profileId: 'engine:claude-cli', state: 'permission-required', checkedAt: 1 },
  ]);
  await waitFor(() =>
    expect(f.row('claude-cli')?.getAttribute('data-local-engine-state')).toBe(
      'permission-required',
    ),
  );
  expect(f.row('codex')?.getAttribute('data-local-engine-state')).toBe('ready');
  expect(f.actions('codex')).toEqual(['recheck']);
  expect(f.actions('claude-cli')).toEqual(['recheck', 'authorize-run']);
});

it('还没有结论的引擎不摆状态', async () => {
  const f = fixture([]);
  await waitFor(() =>
    expect(f.callControl).toHaveBeenCalledWith('local-engines.list', expect.anything()),
  );
  expect(f.row('codex')).not.toBeNull();
  expect(f.row('codex')?.hasAttribute('data-local-engine-state')).toBe(false);
});

it('授权运行：为这款程序申请检查请求的授权，确认后检查并刷新这一行', async () => {
  const f = fixture([
    { profileId: 'engine:claude-cli', state: 'permission-required', checkedAt: 1 },
  ]);
  await waitFor(() => expect(f.actions('claude-cli')).toContain('authorize-run'));
  fireEvent.click(
    f.row('claude-cli')!.querySelector('[data-local-engine-action="authorize-run"]')!,
  );
  await waitFor(() =>
    expect(f.row('claude-cli')?.getAttribute('data-local-engine-state')).toBe('ready'),
  );
  expect(f.call).toHaveBeenCalledWith('process-grants.authorize', {
    requests: [
      { requestId: LOCAL_ENGINES_CHECK_REQUEST_ID, executableId: 'claude', command: 'claude' },
    ],
  });
  expect(f.callControl).toHaveBeenCalledWith('local-engines.check', { id: 'engine:claude-cli' });
  expect(f.actions('claude-cli')).toEqual(['recheck']);
});

it('重新检测只检查，不申请授权', async () => {
  const f = fixture([{ profileId: 'engine:codex', state: 'not-installed', checkedAt: 1 }]);
  await waitFor(() =>
    expect(f.row('codex')?.getAttribute('data-local-engine-state')).toBe('not-installed'),
  );
  fireEvent.click(f.row('codex')!.querySelector('[data-local-engine-action="recheck"]')!);
  await waitFor(() =>
    expect(f.row('codex')?.getAttribute('data-local-engine-state')).toBe('ready'),
  );
  expect(f.call).not.toHaveBeenCalled();
});

it('界面里的品牌图标与清单声明的品牌图标逐字相同', () => {
  const manifest = JSON.parse(readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'))
    .toposPlugin as { declares: { brandIcons: { id: string; src: string }[] } };
  for (const [id, src] of Object.entries(EXTERNAL_PROVIDER_ICONS)) {
    expect(manifest.declares.brandIcons.find((icon) => icon.id === id)?.src).toBe(src);
  }
});
