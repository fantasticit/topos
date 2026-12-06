/**
 * E7b / U15：未安装给安装命令、版本不兼容给更新命令（裁决 Q5=A：只给可复制的终端命令），命令块只在
 * 设置页，输入框恢复行不摆。复制写进剪贴板才标已复制；写不进去不谎报。断言只看数据属性与剪贴板调用。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createLocalEnginesPort } from '@/surface/data/port.js';
import { EngineSettings } from '@/surface/ui/EngineSettings.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fixture(checks: Readonly<Record<string, Readonly<Record<string, unknown>>>>) {
  const callControl = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
    if (method === 'local-engines.list') {
      return { profiles: [], checks: [] };
    }
    if (method === 'local-engines.check') {
      return { ...checks[String(params?.['id'])], checkedAt: 9 };
    }
    return {};
  });
  const port = createLocalEnginesPort({ callControl, call: vi.fn(async () => ({})) });
  const view = render(<EngineSettings port={port} />);
  const row = (id: string) => view.container.querySelector(`[data-local-engine="${id}"]`);
  const block = (id: string) => row(id)?.querySelector('[data-local-engine-command]');
  return { view, row, block };
}

function clipboard(write: (text: string) => Promise<void>) {
  const writeText = vi.fn(write);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  return writeText;
}

it('未安装给安装命令、版本不兼容给更新命令、可用态没有命令块；两款命令各不相同', async () => {
  const f = fixture({
    'engine:codex': { state: 'incompatible' },
    'engine:claude-cli': { state: 'not-installed' },
  });
  await waitFor(() => expect(f.block('claude-cli')).toBeTruthy());
  await waitFor(() => expect(f.block('codex')).toBeTruthy());
  const kinds = [
    f.block('claude-cli')?.getAttribute('data-local-engine-command'),
    f.block('codex')?.getAttribute('data-local-engine-command'),
  ];
  const texts = ['claude-cli', 'codex'].map(
    (id) => f.block(id)?.querySelector('[data-local-engine-command-text]')?.textContent,
  );
  expect(kinds).toEqual(['install', 'update']);
  expect(texts.every((text) => typeof text === 'string' && text.length > 0)).toBe(true);
  expect(new Set(texts).size).toBe(2);
  cleanup();
  const ready = fixture({
    'engine:codex': { state: 'ready' },
    'engine:claude-cli': { state: 'ready' },
  });
  await waitFor(() =>
    expect(ready.row('codex')?.querySelector('[data-local-engine-display]')).toBeTruthy(),
  );
  expect([ready.block('codex'), ready.block('claude-cli')]).toEqual([null, null]);
});

it('复制命令：写进剪贴板的正是命令块里那一行，成功才标已复制', async () => {
  const writeText = clipboard(async () => undefined);
  const f = fixture({
    'engine:codex': { state: 'ready' },
    'engine:claude-cli': { state: 'not-installed' },
  });
  await waitFor(() => expect(f.block('claude-cli')).toBeTruthy());
  const copy = f.block('claude-cli')!.querySelector('[data-local-engine-copy]')!;
  await act(async () => {
    fireEvent.click(copy);
  });
  const text = f
    .block('claude-cli')!
    .querySelector('[data-local-engine-command-text]')!.textContent;
  await waitFor(() => expect(copy.getAttribute('data-copied')).toBe('true'));
  expect(writeText.mock.calls).toEqual([[text]]);
});

it('剪贴板写不进去：不标已复制', async () => {
  clipboard(async () => {
    throw new Error('denied');
  });
  const f = fixture({
    'engine:codex': { state: 'incompatible' },
    'engine:claude-cli': { state: 'ready' },
  });
  await waitFor(() => expect(f.block('codex')).toBeTruthy());
  const copy = f.block('codex')!.querySelector('[data-local-engine-copy]')!;
  await act(async () => {
    fireEvent.click(copy);
  });
  expect(copy.getAttribute('data-copied')).toBe('false');
});
