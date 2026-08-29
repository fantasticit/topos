/**
 * **排队条**：还没执行的那些话，以及用户能对它们做的四件事。
 *
 * 判据一律落在**回调收到了什么**上，不落在画成什么样：顺序是这块交互的全部内容，
 * 而"屏幕上第二行写着什么"证明不了送给宿主的那份顺序是对的。
 *
 * ## 改序为什么回全量身份
 *
 * 与宿主那条 RPC 同一种表达（`session.queue.reorder` 收 `ids[]`）。出队随时可能发生
 * ——泵会认领队首，放行失败还会把它塞回去——所以任何"从第 i 个挪到第 j 个"的说法在
 * 送达时都可能指错人。上移/下移在这一层就换算成新的全量顺序，宿主那边不必再有第二
 * 种解释。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ComposerQueue } from '@/ComposerQueue.js';
import type { QueuedItem } from '@/session-queue.js';

afterEach(cleanup);

const items: readonly QueuedItem[] = [
  { id: 'a', text: '甲', at: 1 },
  { id: 'b', text: '乙', at: 2 },
  { id: 'c', text: '丙', at: 3 },
];

const noop = (): void => undefined;

function renderQueue(overrides: Partial<Parameters<typeof ComposerQueue>[0]> = {}) {
  return render(
    <ComposerQueue
      items={items}
      onPromote={noop}
      onRemove={noop}
      onUpdate={noop}
      onReorder={noop}
      {...overrides}
    />,
  );
}

const rows = (): readonly Element[] => [...document.querySelectorAll('[data-queue-item]')];
const action = (name: string, index = 0): HTMLElement =>
  [...document.querySelectorAll<HTMLElement>(`[data-queue-action="${name}"]`)][
    index
  ] as HTMLElement;

describe('排队条', () => {
  it('一项都没排就整条不渲染——空着的壳比没有更糟', () => {
    render(
      <ComposerQueue
        items={[]}
        onPromote={noop}
        onRemove={noop}
        onUpdate={noop}
        onReorder={noop}
      />,
    );

    expect(document.querySelector('[data-queue-bar]')).toBeNull();
  });

  it('折叠时只摆队首那一行，展开后三行都在', async () => {
    const user = userEvent.setup();
    renderQueue();

    expect(rows()).toHaveLength(1);
    await user.click(action('toggle'));
    expect(rows()).toHaveLength(3);
  });
});

describe('改序', () => {
  it('下移把它和后一项对调，回调收到的是新的全量顺序', async () => {
    const user = userEvent.setup();
    const seen: (readonly string[])[] = [];
    renderQueue({ onReorder: (ids) => seen.push(ids) });

    await user.click(action('toggle'));
    await user.click(action('down', 0));

    expect(seen).toEqual([['b', 'a', 'c']]);
  });

  it('上移同理，方向相反', async () => {
    const user = userEvent.setup();
    const seen: (readonly string[])[] = [];
    renderQueue({ onReorder: (ids) => seen.push(ids) });

    await user.click(action('toggle'));
    await user.click(action('up', 2));

    expect(seen).toEqual([['a', 'c', 'b']]);
  });

  it('队首不给上移、队尾不给下移——摆一个点了没反应的钮比不摆更糟', async () => {
    const user = userEvent.setup();
    renderQueue();

    await user.click(action('toggle'));
    expect([
      (action('up', 0) as HTMLButtonElement).disabled,
      (action('down', 2) as HTMLButtonElement).disabled,
    ]).toEqual([true, true]);
  });
});

describe('单项操作', () => {
  it('立即执行与撤掉各自把那一项的身份交出去', async () => {
    const user = userEvent.setup();
    const promoted: string[] = [];
    const removed: string[] = [];
    renderQueue({ onPromote: (id) => promoted.push(id), onRemove: (id) => removed.push(id) });

    await user.click(action('toggle'));
    await user.click(action('promote', 1));
    await user.click(action('remove', 2));

    expect([promoted, removed]).toEqual([['b'], ['c']]);
  });

  it('改文本：Enter 保存，Esc 一个字都不提交', async () => {
    const user = userEvent.setup();
    const saved: [string, string][] = [];
    renderQueue({ onUpdate: (id, text) => saved.push([id, text]) });

    await user.click(action('toggle'));
    await user.click(action('edit', 0));
    await user.keyboard('改过了{Enter}');
    expect(saved).toEqual([['a', '甲改过了']]);

    await user.click(action('edit', 1));
    await user.keyboard('这句不算{Escape}');
    expect(saved).toEqual([['a', '甲改过了']]);
  });
});
