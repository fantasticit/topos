/**
 * **「工作区 (0) · 任务 (0)」在说谎。**
 *
 * 那两个零不是"确实没有"，是"还没问过"——宿主首轮拉取要几百毫秒，而这一行从第一帧
 * 起就把它写成了结论。用户看到的是"您没有任务"，随后它跳成 12。
 *
 * 判据落在**结构**上而不是那几个字上：真数字在不在场（`data-task-counts`）、这一段
 * 有没有承认自己还在等（`data-loading`）。文案会改，这条规矩不会。
 *
 * `bootstrapped` 这个事实本来就有（`live-state.ts` 立它正是为了分开"还没问过"与
 * "问过了确实是空"），这里只是把它接到这一行上。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { createFakeHost } from '../../fake-host.js';

afterEach(cleanup);

function toggle(): Element | null {
  return document.querySelector('[data-task-section-toggle]');
}

it('首轮拉取还没回话时，这一段承认自己在等，且一个数字都不给', () => {
  const host = createFakeHost();
  host.call = () => new Promise(() => undefined);
  render(<App bridge={host} />);
  expect(toggle()?.getAttribute('data-loading')).toBe('true');
  expect(document.querySelector('[data-task-counts]')).toBeNull();
});

it('首轮拉取走完之后，数字才出现', async () => {
  const host = createFakeHost();
  render(<App bridge={host} />);
  await waitFor(() => {
    expect(toggle()?.getAttribute('data-loading')).toBe('false');
  });
  expect(document.querySelector('[data-task-counts]')).not.toBeNull();
});

it('一台确实什么都没有的机器，问完之后照样给零——加载态不许赖着不走', async () => {
  const host = createFakeHost();
  render(<App bridge={host} />);
  await waitFor(() => {
    expect(document.querySelector('[data-task-counts]')?.getAttribute('data-workspaces')).toBe('0');
  });
});
