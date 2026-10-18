/**
 * 条目标记的通用渲染契约（U6 `mark`，design §23.9 S-APP-07）。夹具是中性的合成描述，
 * 不点名任何插件。
 *
 * 判据都落在 DOM 的档位属性上（`data-mark` / `data-mark-motion` / `data-item-focus`），
 * 不断言颜色与文案——标记的颜色只由闭集查表得出，那张表本身就是被测对象。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import { presentationOf, type Presentation } from '@/shared/lib/presentation.js';

afterEach(cleanup);

function viewOf(raw: Record<string, unknown>): Presentation {
  const view = presentationOf(raw);
  if (view === undefined) {
    throw new Error('这份描述本该读得出来');
  }
  return view;
}

function card(items: readonly Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return viewOf({ title: '合成清单', blocks: [{ kind: 'items', items }], ...extra });
}

function marksOf(container: HTMLElement): readonly string[] {
  return [...container.querySelectorAll('[data-presentation-item]')].map(
    (node) => node.getAttribute('data-mark') ?? 'plain',
  );
}

describe('带标记的条目块', () => {
  it('六档标记各自落在自己的档位上，图形两两不同', () => {
    const marks = ['done', 'running', 'pending', 'blocked', 'failed', 'stopped'];
    const { container } = render(
      <PresentationCard view={card(marks.map((mark) => ({ label: mark, mark })))} />,
    );

    expect(marksOf(container)).toEqual(marks);
    expect(
      [...container.querySelectorAll('[data-mark-glyph]')].map((node) =>
        node.getAttribute('data-mark-glyph'),
      ),
    ).toEqual(marks);
  });

  it('只有「运行中」旋转；「待办」是静止的图形', () => {
    const { container } = render(
      <PresentationCard
        view={card([
          { label: '一', mark: 'running' },
          { label: '二', mark: 'pending' },
        ])}
      />,
    );

    expect(
      [...container.querySelectorAll('[data-mark-glyph]')].map((node) =>
        node.getAttribute('data-mark-motion'),
      ),
    ).toEqual(['spin', 'still']);
  });

  it('闭集外的标记当作缺席：标记位留空、状态字照常，不落到任何缺省图形', () => {
    const { container } = render(
      <PresentationCard
        view={card([
          { label: '读取上游目录', mark: 'done', state: '已完成' },
          { label: '比对本地副本', mark: 'verifying', state: '校验中' },
          { label: '写入差异报告' },
        ])}
      />,
    );

    expect(marksOf(container)).toEqual(['done', 'none', 'none']);
    expect(container.querySelectorAll('[data-mark-glyph]')).toHaveLength(1);
    expect(container.textContent).toContain('校验中');
  });

  it('整块没有任何标记时走现状通用条目（不预留标记位）', () => {
    const { container } = render(
      <PresentationCard view={card([{ label: '一', tone: 'teal' }, { label: '二' }])} />,
    );

    expect(container.querySelector('[data-items-marked]')).toBeNull();
    expect(marksOf(container)).toEqual(['plain', 'plain']);
  });

  it('标签至多两枚，按数组顺序排在标题后', () => {
    const { container } = render(
      <PresentationCard
        view={card([
          {
            label: '复核安装包签名',
            mark: 'blocked',
            tags: [
              { label: '派生运行', tone: 'violet' },
              { label: '等待审批', tone: 'amber' },
              '第三枚',
            ],
          },
        ])}
      />,
    );

    expect(
      [...container.querySelectorAll('[data-presentation-chip]')].map((node) =>
        node.getAttribute('data-presentation-chip'),
      ),
    ).toEqual(['派生运行', '等待审批']);
  });

  it('焦点只认文档序第一条；本卡不是该插件最新一张时一条都不认', () => {
    const view = card([
      { label: '一', mark: 'done' },
      { label: '二', mark: 'running', focused: true },
      { label: '三', mark: 'pending', focused: true },
    ]);
    const honored = render(<PresentationCard view={view} />);
    const focused = [...honored.container.querySelectorAll('[data-item-focus="true"]')];
    expect(focused.map((node) => node.getAttribute('data-presentation-item'))).toEqual(['二']);
    cleanup();

    const stale = render(<PresentationCard view={view} focusHonored={false} />);
    expect(stale.container.querySelectorAll('[data-item-focus="true"]')).toHaveLength(0);
  });

  it('条目键经平台生成锚点；卡片外层留一份锚点清单供折叠时降级', () => {
    const anchorOf = (key: string) => `anchor:${key}`;
    const { container } = render(
      <PresentationCard
        view={card([
          { label: '一', mark: 'done', key: 'item:1' },
          { label: '二', mark: 'running' },
        ])}
        anchorOf={anchorOf}
      />,
    );

    expect(
      [...container.querySelectorAll('[data-dock-target]')].map((node) =>
        node.getAttribute('data-dock-target'),
      ),
    ).toEqual(['anchor:item:1']);
    expect(
      JSON.parse(
        container
          .querySelector('[data-dock-card-targets]')
          ?.getAttribute('data-dock-card-targets') ?? '[]',
      ),
    ).toEqual(['anchor:item:1']);
  });

  it('插件停用：运行中停转（图形不变），有未终结标记时卡底一行脚注；全部终结则没有', () => {
    const live = card([{ label: '一', mark: 'running' }], { icon: 'circle-notch' });
    const stalled = render(<PresentationCard view={live} ownerDisabled />);
    expect(
      [...stalled.container.querySelectorAll('[data-mark-motion]')].map((node) =>
        node.getAttribute('data-mark-motion'),
      ),
    ).toEqual(['still', 'still']);
    expect(stalled.container.querySelector('[data-presentation-stalled]')).not.toBeNull();
    cleanup();

    const settled = render(
      <PresentationCard view={card([{ label: '一', mark: 'done' }])} ownerDisabled />,
    );
    expect(settled.container.querySelector('[data-presentation-stalled]')).toBeNull();
  });
});
