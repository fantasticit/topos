/**
 * 「从日常浏览器导入登录状态」一行（U29）的状态：没有可导入的浏览器时不出现；导入在途时按钮
 * 加载、下拉禁用、不重复发起；成功与失败各有可辨的结果行。定位用数据属性与角色，不断言文案。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { IMPORT_RUN, IMPORT_SOURCES } from '@/import-methods.js';
import { ImportRow } from '@/surface/ImportRow.js';

afterEach(cleanup);

const SOURCES = {
  sources: [
    { id: 'chrome', name: 'Google Chrome' },
    { id: 'edge', name: 'Microsoft Edge' },
  ],
};

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function mount(
  run: (params?: Record<string, unknown>) => Promise<unknown>,
  sources: unknown = SOURCES,
) {
  const callControl = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === IMPORT_SOURCES) {
      return sources;
    }
    return method === IMPORT_RUN ? run(params) : undefined;
  });
  render(<ImportRow client={{ callControl } as unknown as PluginSurfaceClient} />);
  return callControl;
}

const row = () => document.querySelector('[data-browser-import]');
const runButton = () => document.querySelector<HTMLElement>('[data-browser-import-run]')!;
const resultOf = () =>
  document
    .querySelector('[data-browser-import-result]')
    ?.getAttribute('data-browser-import-result');
const runsOf = (callControl: ReturnType<typeof mount>) =>
  callControl.mock.calls.filter(([method]) => method === IMPORT_RUN);

describe('导入登录状态', () => {
  it.each([[{ sources: [] }], [null]])('没有可导入的浏览器（%j）时整行不出现', async (answer) => {
    const callControl = mount(async () => ({ imported: true, sites: 1 }), answer);
    await waitFor(() => expect(callControl).toHaveBeenCalledWith(IMPORT_SOURCES));
    expect(row()).toBeNull();
  });

  it('缺省选第一个浏览器；导入在途时再点不重复发起、下拉禁用；成功后出结果', async () => {
    const answer = pending<unknown>();
    const callControl = mount(() => answer.promise);
    await waitFor(() => expect(row()).not.toBeNull());
    fireEvent.click(runButton());
    fireEvent.click(runButton());
    await waitFor(() => expect(runButton().getAttribute('aria-busy')).toBe('true'));
    expect(document.querySelector('[data-browser-import] .ant-select-disabled')).not.toBeNull();
    answer.resolve({ imported: true, sites: 23 });
    await waitFor(() => expect(resultOf()).toBe('imported'));
    expect(screen.getByRole('status')).not.toBeNull();
    expect(runsOf(callControl)).toEqual([[IMPORT_RUN, { source: 'chrome' }]]);
  });

  it('答不成或调用失败都给出失败结果（警示角色），可以再试', async () => {
    let attempt = 0;
    const callControl = mount(async () => {
      attempt += 1;
      if (attempt === 1) {
        return { imported: false };
      }
      throw new Error('unreachable');
    });
    await waitFor(() => expect(row()).not.toBeNull());
    fireEvent.click(runButton());
    await waitFor(() => expect(resultOf()).toBe('failed'));
    expect(screen.getByRole('alert')).not.toBeNull();
    // 组件库的按钮在加载态收起后才重新接收点击。
    await waitFor(() => expect(runButton().classList.contains('ant-btn-loading')).toBe(false));
    fireEvent.click(runButton());
    await waitFor(() => expect(runsOf(callControl)).toHaveLength(2));
    await waitFor(() => expect(resultOf()).toBe('failed'));
  });

  it('换一个浏览器：结果收起，下一次导入带新标识', async () => {
    const callControl = mount(async () => ({ imported: false }));
    await waitFor(() => expect(row()).not.toBeNull());
    fireEvent.click(runButton());
    await waitFor(() => expect(resultOf()).toBe('failed'));
    fireEvent.mouseDown(
      document.querySelector('[data-browser-import] .ant-select-selector') ??
        document.querySelector('[data-browser-import] .ant-select')!,
    );
    await waitFor(() =>
      expect(document.querySelectorAll('.ant-select-item-option').length).toBe(2),
    );
    fireEvent.click(document.querySelectorAll('.ant-select-item-option')[1]!);
    await waitFor(() => expect(resultOf()).toBeUndefined());
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(runsOf(callControl).at(-1)).toEqual([IMPORT_RUN, { source: 'edge' }]),
    );
  });
});
