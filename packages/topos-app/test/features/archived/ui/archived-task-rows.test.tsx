/**
 * 已归档任务列表里的**引用**。
 *
 * 守的是一条硬线：`@agent{claude|Claude Code}` 这种内部记法一个字符都不许上屏
 * （`rules/user-facing-copy.md` 禁令一）。断的是"有没有芯片、芯片指着谁、纯文本里
 * 还有没有原文残留"，不是它长什么样。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { ArchivedTaskRows } from '@/features/archived/ui/ArchivedTaskRows.js';

afterEach(cleanup);

const MENTION_TITLE = '@agent{claude|Claude Code} 你好';

function mount(title: string) {
  return render(
    <ArchivedTaskRows
      rows={[
        {
          sessionId: 's1',
          workspaceId: 'w1',
          title,
          archivedAt: 1_757_000_000_000,
          createdAt: 1_756_900_000_000,
        },
      ]}
      grouped={false}
      busyId={null}
      nameOf={() => 'topos'}
      onRestore={() => undefined}
      onRemove={() => undefined}
    />,
  );
}

it('标题里的引用画成芯片，芯片指着被提及的那一个', () => {
  mount(MENTION_TITLE);

  const chip = document.querySelector('[data-mention-kind="agent"]');

  expect(chip?.getAttribute('data-mention-id')).toBe('claude');
  expect(chip?.getAttribute('data-mention-label')).toBe('Claude Code');
});

it('整行的纯文本里没有一处内部记法残留', () => {
  mount(MENTION_TITLE);

  const row = document.querySelector('[data-testid="archived-row-s1"]');

  expect(row?.textContent).not.toContain('@agent{');
  expect(row?.textContent).not.toContain('|Claude Code}');
});

it('两枚按钮的可读名字也说人话——读屏不该把花括号一个字符一个字符念出来', () => {
  mount(MENTION_TITLE);

  const labels = [...document.querySelectorAll('button')].map(
    (node) => node.getAttribute('aria-label') ?? '',
  );

  expect(labels.every((label) => !label.includes('@agent{'))).toBe(true);
  expect(labels.some((label) => label.includes('Claude Code'))).toBe(true);
});

it('没有引用的标题一个芯片都不造', () => {
  mount('重做插件卡片');

  expect(document.querySelector('[data-mention-kind]')).toBeNull();
});
