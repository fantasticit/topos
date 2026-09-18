// @vitest-environment jsdom
/**
 * **列表里每一行左边那枚图标，说的是"这是什么"。**
 *
 * 判据分两层，顺序不能反：先看知识库自己的分类（目录 / 约定 / 整理记录是**知识库的
 * 结构**，不是用户的资料），再看扩展名（收进来的资料原样保留后缀，而用户认得出的正是
 * 那个后缀）。认不出来的落到通用文档图标——不留暗档，也不为每种冷门后缀单画一枚。
 *
 * **为什么值得一份用例**：这一串判断里任何一条写漏，屏幕上都只是"图标不太对"，
 * 不报错、不崩、也不会有人专门去看。而它同时是 `data-wiki-kind` 那个钩子的取值来源。
 *
 * 断的是**同类同图标、异类异图标**，不断某一枚图标的名字——名字是表现层
 * （`topos/no-presentation-assertion`），而"这两种东西该不该长得一样"是行为。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@/surface/ui/WikiPane.js';

afterEach(cleanup);

/** 每一行那枚图标的形状指纹：取 SVG 内部结构，不取类名也不取颜色。 */
function iconsOf(container: HTMLElement): Map<string, string> {
  const out = new Map<string, string>();
  for (const row of container.querySelectorAll('[data-wiki-page]')) {
    const path = row.getAttribute('data-wiki-page') ?? '';
    out.set(path, row.querySelector('svg')?.innerHTML ?? '');
  }
  return out;
}

function draw(files: readonly { path: string; text: string }[]) {
  const view = render(
    <WikiPane
      workspaceId="one"
      workspaces={[{ id: 'one', name: 'One' }]}
      onWorkspace={vi.fn()}
      onCompose={vi.fn()}
      port={{
        snapshot: buildWikiSnapshot([...files]),
        loading: false,
        error: undefined,
        refresh: vi.fn(),
      }}
    />,
  );
  return iconsOf(view.container);
}

describe('每一行左边那枚图标', () => {
  it('知识库自己的三种结构各有各的图标，且都不同于普通页面', () => {
    /*
     * **三条路径都得照分类判据写准**：约定文件在库根上（`SCHEMA.md`），目录与整理
     * 记录在 `gen/` 下。取样写成 `gen/SCHEMA.md` 的话它落回普通页面，与下面那一页
     * 同图标——而原先那条 `> 1` 的断言看不出这件事，于是约定那一枚从来没被测过。
     */
    const icons = draw([
      { path: 'gen/index.md', text: '# 目录' },
      { path: 'SCHEMA.md', text: '# 约定' },
      { path: 'gen/log.md', text: '# 整理记录' },
      { path: 'gen/alpha.md', text: '# 普通一页' },
    ]);

    const shown = [...icons.values()].filter((one) => one !== '');

    /*
     * **四个各不相同**，不是"至少有两种"。
     *
     * 原先写的是 `>= 2` 与 `> 1`，那表达不了用例名说的「三种各有各的」：实测把
     * 整理记录与约定两种都改成返回目录那一枚（三种结构塌成一枚），5/5 全绿。
     * 隔壁按扩展名分的那条写的就是 `toBe(4)`，这里与它对齐。
     */
    expect(shown).toHaveLength(4);
    expect(new Set(shown).size).toBe(4);
  });

  it('按扩展名分：网页 / 演示 / PDF / 文档 各一枚，互不相同', () => {
    const icons = draw([
      { path: 'raw/page.html', text: '' },
      { path: 'raw/deck.pptx', text: '' },
      { path: 'raw/paper.pdf', text: '' },
      { path: 'raw/memo.docx', text: '' },
    ]);

    const shown = [...icons.values()];

    expect(shown).toHaveLength(4);
    expect(new Set(shown).size).toBe(4);
  });

  it('同一类的别名后缀落到同一枚（htm/html、ppt/key/pptx、doc/docx）', () => {
    const icons = draw([
      { path: 'raw/a.html', text: '' },
      { path: 'raw/b.htm', text: '' },
      { path: 'raw/c.pptx', text: '' },
      { path: 'raw/d.ppt', text: '' },
      { path: 'raw/e.key', text: '' },
      { path: 'raw/f.docx', text: '' },
      { path: 'raw/g.doc', text: '' },
    ]);

    expect(icons.get('raw/a.html')).toBe(icons.get('raw/b.htm'));
    expect(icons.get('raw/c.pptx')).toBe(icons.get('raw/d.ppt'));
    expect(icons.get('raw/c.pptx')).toBe(icons.get('raw/e.key'));
    expect(icons.get('raw/f.docx')).toBe(icons.get('raw/g.doc'));
  });

  it('认不出的后缀与没有后缀，都落到同一枚通用文档图标', () => {
    const icons = draw([
      { path: 'raw/thing.xyz', text: '' },
      { path: 'raw/README', text: '' },
      { path: 'raw/plain.txt', text: '' },
    ]);

    expect(icons.get('raw/thing.xyz')).toBe(icons.get('raw/README'));
    expect(icons.get('raw/thing.xyz')).toBe(icons.get('raw/plain.txt'));
  });

  it('大写后缀与小写后缀算同一类', () => {
    const icons = draw([
      { path: 'raw/upper.PDF', text: '' },
      { path: 'raw/lower.pdf', text: '' },
    ]);

    expect(icons.get('raw/upper.PDF')).toBe(icons.get('raw/lower.pdf'));
  });
});
