/**
 * 命令面板结果行里的**引用**。
 *
 * 与归档列表那一份守的是同一条线：内部记法不上屏。多守一件——**命中高亮还在**，
 * 因为把标题从一段纯文本换成"文本 + 芯片"最容易顺手丢掉的就是它。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { PaletteItem } from '@/features/command-palette/model/palette-types.js';
import { PaletteRow } from '@/features/command-palette/ui/PaletteRows.js';

afterEach(cleanup);

const item = (title: string): PaletteItem => ({
  id: 'task:s-1',
  kind: 'task',
  title,
  action: { type: 'open-session', sessionId: 's-1' },
});

function mount(title: string, needle = '') {
  return render(
    <PaletteRow
      item={item(title)}
      active={false}
      now={0}
      needle={needle}
      onRun={vi.fn()}
      onHover={vi.fn()}
    />,
  );
}

it('执行者引用画成芯片，芯片指着被提及的那一个', () => {
  mount('@agent{claude|Claude Code} 你好');

  const chip = document.querySelector('[data-mention-kind="agent"]');

  expect(chip?.getAttribute('data-mention-id')).toBe('claude');
  expect(chip?.getAttribute('data-mention-label')).toBe('Claude Code');
});

it('专家引用同样画成芯片，且拿得到名字就用名字', () => {
  mount('@expert{local-claude-code|Claude Code}');

  const chip = document.querySelector('[data-mention-kind="expert"]');

  expect(chip?.getAttribute('data-mention-id')).toBe('local-claude-code');
  expect(chip?.getAttribute('data-mention-label')).toBe('Claude Code');
});

it('整行的纯文本里没有一处内部记法残留', () => {
  mount('@agent{claude|Claude Code} 你好');

  const row = document.querySelector('[data-palette-row]');

  expect(row?.textContent).not.toContain('@agent{');
  expect(row?.textContent).not.toContain('|Claude Code}');
});

it('命中高亮照旧落在标题的文本那一段上', () => {
  mount('@agent{claude|Claude Code} 排查登录失败', '登录');

  const marks = [...document.querySelectorAll('mark')].map((node) => node.textContent);

  expect(marks).toEqual(['登录']);
});

it('没有引用的标题走原来那条路：不造芯片，高亮照旧', () => {
  mount('排查登录失败', '登录');

  expect(document.querySelector('[data-mention-kind]')).toBeNull();
  expect(document.querySelector('mark')?.textContent).toBe('登录');
});
