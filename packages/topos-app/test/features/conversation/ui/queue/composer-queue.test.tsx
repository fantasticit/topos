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
import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ComposerQueue } from '@/features/conversation/ui/queue/ComposerQueue.js';
import { type QueuedItem } from '@/platform/host/contracts/queued-item.js';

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
      onRecall={noop}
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
        onRecall={noop}
        onReorder={noop}
      />,
    );

    expect(document.querySelector('[data-queue-bar]')).toBeNull();
  });

  it('默认完整摆出每一项，不用展开才看得全队列', () => {
    renderQueue();

    expect(rows()).toHaveLength(3);
    expect(document.querySelector('[data-queue-action="toggle"]')).toBeNull();
  });

  it('把技能、专家与文件引用显示为与对话区一致的语义芯片', () => {
    renderQueue({
      items: [
        {
          id: 'mentions',
          text: '请用 @skill{svg-slide-skill} 交给 @expert{reviewer} 检查 @file{uploads/report.pdf|报告.pdf}',
          at: 1,
        },
      ],
    });

    expect(
      document.querySelector('[data-mention-kind="skill"][data-mention-id="svg-slide-skill"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-mention-kind="expert"][data-mention-id="reviewer"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-mention-kind="file"][data-mention-id="uploads/report.pdf"]'),
    ).not.toBeNull();
    expect(rows()[0]?.textContent).toBe('请用 svg-slide-skill 交给 reviewer 检查 报告.pdf');
  });
});

describe('改序', () => {
  it('拖到另一项上时，回调收到拖拽后的全量顺序', () => {
    const seen: (readonly string[])[] = [];
    renderQueue({ onReorder: (ids) => seen.push(ids) });

    fireEvent.dragStart(rows()[0] as Element, {
      dataTransfer: { effectAllowed: '', setData: noop },
    });
    fireEvent.dragOver(rows()[2] as Element, {
      dataTransfer: { dropEffect: '' },
    });
    fireEvent.drop(rows()[2] as Element);

    expect(seen).toEqual([['b', 'c', 'a']]);
  });

  it('不再显示上下移动按钮', () => {
    renderQueue();

    expect(document.querySelector('[data-queue-action="up"]')).toBeNull();
    expect(document.querySelector('[data-queue-action="down"]')).toBeNull();
  });

  it('键盘聚焦行后可用 Alt+方向键完成等价改序', () => {
    const seen: (readonly string[])[] = [];
    renderQueue({ onReorder: (ids) => seen.push(ids) });

    fireEvent.keyDown(rows()[1] as Element, { key: 'ArrowUp', altKey: true });

    expect(seen).toEqual([['b', 'a', 'c']]);
  });
});

describe('单项操作', () => {
  it('立即执行与撤掉各自把那一项的身份交出去', async () => {
    const user = userEvent.setup();
    const promoted: string[] = [];
    const removed: string[] = [];
    renderQueue({ onPromote: (id) => promoted.push(id), onRemove: (id) => removed.push(id) });

    await user.click(action('promote', 1));
    await user.click(action('remove', 2));

    expect([promoted, removed]).toEqual([['b'], ['c']]);
  });

  it('编辑把这一项交回主输入框，不在队列行里另开编辑器', async () => {
    const user = userEvent.setup();
    const recalled: QueuedItem[] = [];
    renderQueue({ onRecall: (item) => recalled.push(item) });

    await user.click(action('edit', 0));
    expect(recalled).toEqual([items[0]]);
    expect(document.querySelector('[data-queue-editor]')).toBeNull();
  });
});
