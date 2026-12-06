/**
 * E9 / U17 v2：设置页「新任务的默认权限」。从未改过时停在越界询问；受限档一选即存；完全放行先举起
 * 确认、确认后才存；保存失败回到原档。断言只看数据属性与控制调用，不看文案或颜色。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createLocalEnginesPort } from '@/surface/data/port.js';
import { EngineSettings } from '@/surface/ui/EngineSettings.js';

afterEach(cleanup);

function fixture(options: { readonly saved?: string; readonly failSave?: boolean } = {}) {
  const callControl = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
    if (method === 'local-engines.list') {
      return {
        profiles: [],
        checks: [],
        ...(options.saved === undefined ? {} : { defaultPermission: options.saved }),
      };
    }
    if (method === 'local-engines.default-permission.set') {
      if (options.failSave === true) {
        throw new Error('写入失败');
      }
      return { defaultPermission: params?.['level'] };
    }
    if (method === 'local-engines.check') {
      return { state: 'ready', checkedAt: 1 };
    }
    return {};
  });
  const port = createLocalEnginesPort({ callControl, call: vi.fn(async () => ({})) });
  const view = render(<EngineSettings port={port} />);
  const setting = () => view.container.querySelector('[data-default-permission]');
  const current = () => setting()?.getAttribute('data-default-permission');
  const pick = async (level: string) => {
    fireEvent.mouseDown(setting()!.querySelector('.ant-select-selector, .ant-select')!);
    const option = await waitFor(() => {
      const node = document.querySelector(`[data-default-permission-option="${level}"]`);
      expect(node).not.toBeNull();
      return node!;
    });
    fireEvent.click(option);
  };
  const saves = () =>
    callControl.mock.calls
      .filter(([method]) => method === 'local-engines.default-permission.set')
      .map(([, params]) => params?.['level']);
  const confirm = () => view.container.querySelector('[data-default-permission-confirm]');
  return { view, current, pick, saves, confirm };
}

it('从未改过：显示越界询问；落过盘的档读回来照显示', async () => {
  const fresh = fixture();
  await waitFor(() => expect(fresh.current()).toBe('ask-outside'));
  cleanup();
  const saved = fixture({ saved: 'native-auto' });
  await waitFor(() => expect(saved.current()).toBe('native-auto'));
});

it('受限档一选即存', async () => {
  const f = fixture();
  await waitFor(() => expect(f.current()).toBe('ask-outside'));
  await f.pick('read-only');
  await waitFor(() => expect(f.current()).toBe('read-only'));
  expect([f.saves(), f.confirm()]).toEqual([['read-only'], null]);
});

it('完全放行先举起确认，不存；取消则不变；确认后才存', async () => {
  const f = fixture();
  await waitFor(() => expect(f.current()).toBe('ask-outside'));
  await f.pick('full');
  const armed = [f.current(), f.saves(), f.confirm() !== null];
  fireEvent.click(f.view.container.querySelector('[data-default-permission-action="cancel"]')!);
  const cancelled = [f.current(), f.saves(), f.confirm()];
  await f.pick('full');
  await act(async () => {
    fireEvent.click(f.view.container.querySelector('[data-default-permission-action="confirm"]')!);
  });
  await waitFor(() => expect(f.current()).toBe('full'));
  expect([armed, cancelled, f.saves()]).toEqual([
    ['ask-outside', [], true],
    ['ask-outside', [], null],
    ['full'],
  ]);
});

it('保存失败：回到原来的档', async () => {
  const f = fixture({ failSave: true });
  await waitFor(() => expect(f.current()).toBe('ask-outside'));
  await f.pick('native-auto');
  await waitFor(() => expect(f.saves()).toEqual(['native-auto']));
  await waitFor(() => expect(f.current()).toBe('ask-outside'));
});
