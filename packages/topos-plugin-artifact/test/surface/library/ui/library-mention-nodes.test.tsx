/**
 * 「我的文件」那棵树上**按任务分组的那一层**里的引用。
 *
 * 与归档列表、命令面板守的是同一条线：`@agent{claude|Claude Code}` 这种内部记法
 * 一个字符都不许上屏（`control/rules/user-facing-copy.md` 禁令一）。树比那两处更容易漏，
 * 因为节点名是从会话的 `preview` 一路抄下来的（`library-hierarchy.ts`），沿途没有
 * 任何一处会看出它是一段带引用的文本。
 *
 * 断的是结构：有没有芯片、芯片指着谁、纯文本与那几个只吃字符串的口子里还有没有原文。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';
import type { LibraryRow } from '@/surface/library/model/library-row.js';

afterEach(cleanup);

const TASK_TITLE = '@agent{claude|Claude Code} 修一版渲染器';

const ITEMS: readonly LibraryRow[] = [
  {
    id: 'a1',
    name: 'canvas-renderer/index.ts',
    kind: 'code',
    status: 'ok',
    bytes: 12,
    createdAt: 1_700_000_000_000,
    mediaType: 'text/plain',
    sessionId: 's1',
    workspaceId: 'w1',
  } as LibraryRow,
];

function mount(title = TASK_TITLE) {
  return render(
    <LibraryPane
      items={ITEMS}
      workspaces={[{ id: 'w1', name: 'custw' }]}
      sessions={[{ sessionId: 's1', workspaceId: 'w1', preview: title }]}
    />,
  );
}

/** 任务那一层的节点。行标识仍是原文——它是这一行的身份，不上屏。 */
function taskNode(): Element | null {
  return document.querySelector('[data-library-node="task"]');
}

it('任务节点上的引用画成芯片，芯片指着被提及的那一个', () => {
  mount();

  const chip = taskNode()?.querySelector('[data-mention-kind="agent"]');

  expect(chip?.getAttribute('data-mention-id')).toBe('claude');
  expect(chip?.getAttribute('data-mention-label')).toBe('Claude Code');
});

it('专家引用同样画成芯片', () => {
  mount('@expert{local-claude-code|Claude Code} 修一版渲染器');

  const chip = taskNode()?.querySelector('[data-mention-kind="expert"]');

  expect(chip?.getAttribute('data-mention-id')).toBe('local-claude-code');
});

it('节点的纯文本里没有一处内部记法残留', () => {
  mount();

  expect(taskNode()?.textContent).not.toContain('@agent{');
  expect(taskNode()?.textContent).not.toContain('|Claude Code}');
});

it('读屏名说人话——花括号不该被一个字符一个字符念出来', () => {
  mount();

  const text = taskNode()?.querySelector('[aria-label]');

  expect(text?.getAttribute('aria-label')).toBe('@Claude Code 修一版渲染器');
});

it('悬浮提示（名字被截断时唯一能看全的地方）同样说人话', async () => {
  mount();
  await userEvent.hover(taskNode()?.querySelector('[aria-label]') as HTMLElement);

  const tip = await waitFor(() => screen.getByRole('tooltip'));

  expect(tip.textContent).not.toContain('@agent{');
  expect(tip.textContent).toContain('@Claude Code');
});

/**
 * **第三个只吃字符串的口子，也是最容易漏的一个**：勾选框的可读名由 `getCheckboxProps`
 * 给。分组不再渲染复选框，带引用的文件名仍须经过纯文本转换。
 */
it('勾选框的可读名同样说人话', () => {
  render(
    <LibraryPane
      items={ITEMS.map((item) => ({ ...item, name: `${TASK_TITLE}.md` }))}
      workspaces={[{ id: 'w1', name: 'custw' }]}
      sessions={[{ sessionId: 's1', workspaceId: 'w1', preview: TASK_TITLE }]}
      onAddToTask={async () => undefined}
    />,
  );

  const labels = [...document.querySelectorAll('[aria-label^="选择文件："]')].map(
    (node) => node.getAttribute('aria-label') ?? '',
  );

  expect(labels.length).toBeGreaterThan(0);
  expect(labels.every((label) => !label.includes('@agent{'))).toBe(true);
  expect(labels.some((label) => label.includes('@Claude Code'))).toBe(true);
});

it('没有引用的任务名一个芯片都不造', () => {
  mount('修一版渲染器');

  expect(taskNode()?.querySelector('[data-mention-kind]')).toBeNull();
});

it('按屏幕上读到的名字搜得到这个任务底下的文件', () => {
  const view = mount();
  const box = view.container.querySelector('[data-library-search="true"]') as HTMLInputElement;

  fireEvent.change(box, { target: { value: 'Claude Code' } });

  expect(taskNode()).not.toBeNull();
});

/**
 * 名字与后面那句话之间**在屏幕上是连着的**，在原文里隔着一个 `}`。这一条是拿原文
 * 匹配与拿人话匹配唯一分得开的正向形态——只断"打名字搜得到"分不开，因为原文里
 * 本来就抄着一份名字。
 */
it('跨过芯片右边界的一段也搜得到', () => {
  const view = mount('@agent{claude|Claude Code}的渲染器');
  const box = view.container.querySelector('[data-library-search="true"]') as HTMLInputElement;

  fireEvent.change(box, { target: { value: 'Code的' } });

  expect(taskNode()).not.toBeNull();
});

it('打内部记法搜不到', () => {
  const view = mount();
  const box = view.container.querySelector('[data-library-search="true"]') as HTMLInputElement;

  fireEvent.change(box, { target: { value: '@agent{claude' } });

  expect(taskNode()).toBeNull();
});
