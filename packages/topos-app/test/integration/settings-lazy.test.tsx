/**
 * **设置浮层用到时才加载。**
 *
 * 它只在用户打开设置时才画，却是静态进首屏主包的（连同诊断、安全、记忆、日期选择器
 * 等几页，实测 162 KB，未压缩）。这里钉的是：打开之前设置页模块一次都没加载，打开之后
 * 加载并画出来。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createFakeHost } from '../fake-host.js';

const loaded = vi.hoisted(() => ({ settings: 0 }));

vi.mock('@/app/composition/AppSettings.js', async (importOriginal) => {
  loaded.settings += 1;
  return importOriginal();
});

const { App } = await import('@/app/App.js');

/*
 * 空闲预取关掉：它会在应用起来之后提前拉好设置页（`idle-preload.ts`），那样「打开之前
 * 一次都没加载」就取决于这条用例跑得够不够快。这里要钉的只是按需加载本身。
 */
const globals = window as unknown as { requestIdleCallback?: (callback: () => void) => number };
beforeEach(() => {
  globals.requestIdleCallback = () => 0;
});
afterEach(() => {
  cleanup();
  delete globals.requestIdleCallback;
});

it('打开设置之前不加载设置页；打开之后加载并画出来', async () => {
  const user = userEvent.setup();
  render(<App bridge={createFakeHost()} />);
  const open = await waitFor(() => {
    const button = document.querySelector<HTMLElement>('[data-open-settings]');
    expect(button).not.toBeNull();
    return button!;
  });
  expect(loaded.settings).toBe(0);
  await user.click(open);
  await waitFor(() => expect(document.querySelector('[data-settings-pane]')).not.toBeNull());
  expect(loaded.settings).toBe(1);
});
