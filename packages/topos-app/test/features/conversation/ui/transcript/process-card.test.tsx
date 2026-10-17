import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';
import { FilePageTitleProvider } from '@/shared/ui/FilePageTitleProvider.js';
import type { ServerFrame } from '@topos/core/protocol';

import {
  cardFrameOf,
  rowsOfFrames,
  type FixtureItem,
} from '../../../../fixtures/plugin-activity.js';

afterEach(cleanup);

function eventFrame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'r', seq, ts: seq, kind: 'event', event } as never;
}

const toolRow: GuiRow = {
  id: 'c1',
  kind: 'tool',
  callId: 'c1',
  seq: 1,
  frozen: false,
  name: 'Write',
  preview: '- 一\n- 二\n\n```sh\nls\n```',
};

function headChildHosting(head: Element, slot: Element): Element | undefined {
  return Array.from(head.children).find((child) => child === slot || child.contains(slot));
}

describe('过程卡片', () => {
  it('折叠头的图标与标题分槽并列，不被裹进同一层', () => {
    render(
      <ProcessCard row={{ id: 'th', kind: 'think', seq: 1, frozen: false, text: 'plan first' }} />,
    );
    const head = document.querySelector('[data-process-toggle]');
    expect(head).not.toBeNull();
    const icon = head?.querySelector('[data-process-icon]');
    const title = head?.querySelector('[data-process-title]');
    expect(icon).not.toBeNull();
    expect(title).not.toBeNull();
    expect(icon?.querySelector('svg')).not.toBeNull();
    expect(headChildHosting(head as Element, icon as Element)).not.toBe(
      headChildHosting(head as Element, title as Element),
    );
  });

  it('有 locator 才渲染打开资料库入口', () => {
    const onOpenLibrary = vi.fn();
    render(
      <FilePageTitleProvider title="示例页">
        <ProcessCard row={{ ...toolRow, locator: 'sha256:9f2b' }} onOpenLibrary={onOpenLibrary} />
      </FilePageTitleProvider>,
    );
    const open = document.querySelector('[data-open-library]');
    expect(open).not.toBeNull();
    expect(document.querySelector('[data-row="tool"]')?.getAttribute('data-locator')).toBe(
      'sha256:9f2b',
    );
    fireEvent.click(open as HTMLElement);
    expect(onOpenLibrary).toHaveBeenCalledTimes(1);
  });

  it('没有 locator 不装成可点', () => {
    render(<ProcessCard row={toolRow} onOpenLibrary={() => undefined} />);
    expect(document.querySelector('[data-open-library]')).toBeNull();
    expect(document.querySelector('[data-row="tool"]')?.getAttribute('data-locator')).toBeNull();
  });

  it('子卡带 data-parent，不解析 id', () => {
    render(<ProcessCard row={{ ...toolRow, parentId: 'root' }} />);
    expect(document.querySelector('[data-row="tool"]')?.getAttribute('data-parent')).toBe('root');
  });
});

/** 折叠那几条要一张**真的有东西可展开**的卡：多行正文的工具行。 */
const roomyRow: GuiRow = { ...toolRow, preview: '第一行\n第二行' };

describe('过程卡片可折叠', () => {
  it('运行中的默认展开，点头部就收起', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<ProcessCard row={roomyRow} />);
    expect(document.querySelector('[data-process-content]')).not.toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelector('[data-process-content]')).toBeNull();
  });

  it('已完成的默认收起，点头部才展开', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<ProcessCard row={{ ...roomyRow, status: 'completed', frozen: true }} />);
    expect(document.querySelector('[data-process-content]')).toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelector('[data-process-content]')).not.toBeNull();
  });

  it('折叠状态各卡片各管各的，不是一个全局开关', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(
      <>
        <ProcessCard row={{ ...roomyRow, id: 'tool-a', parentId: 'a' }} />
        <ProcessCard row={{ ...roomyRow, id: 'tool-b', parentId: 'b' }} />
      </>,
    );
    const first = document.querySelector('[data-parent="a"]');
    const second = document.querySelector('[data-parent="b"]');
    await user.click(first?.querySelector('[data-process-toggle]') as HTMLElement);
    expect(first?.querySelector('[data-process-content]')).toBeNull();
    expect(second?.querySelector('[data-process-content]')).not.toBeNull();
  });
});

describe('过程卡片的名字', () => {
  it('认得的工具名换成中文名', () => {
    render(<ProcessCard row={{ ...toolRow, name: 'ask_user' }} />);
    expect(document.querySelector('[data-process-title]')?.getAttribute('data-process-title')).toBe(
      '向用户提问',
    );
  });

  it('认不出的工具名原样显示，不硬造', () => {
    render(<ProcessCard row={{ ...toolRow, name: 'zoink_frobnicate' }} />);
    expect(document.querySelector('[data-process-title]')?.getAttribute('data-process-title')).toBe(
      'zoink_frobnicate',
    );
  });
});

describe('过程卡片详情走 markdown', () => {
  it('工具输出里的列表与代码块解析成结构，不是一坨纯文本', () => {
    render(<ProcessCard row={toolRow} />);
    expect(document.querySelectorAll('[data-process-content] li')).toHaveLength(2);
    expect(document.querySelector('[data-process-content] pre code')).not.toBeNull();
  });

  it('入参那一行不进渲染器，照旧一行字', () => {
    render(<ProcessCard row={{ ...toolRow, detailKind: 'plain' }} />);
    expect(document.querySelectorAll('[data-process-content] li')).toHaveLength(0);
    expect(document.querySelector('[data-process-content] pre code')).toBeNull();
  });

  it('执行命令的终端输出不当链接解析', () => {
    render(
      <ProcessCard
        row={{
          ...toolRow,
          name: 'Bash',
          preview: 'curl -I https://127.0.0.1:8080 200',
        }}
      />,
    );
    expect(
      document.querySelector('[data-process-detail]')?.getAttribute('data-process-detail'),
    ).toBe('plain');
    expect(document.querySelector('[data-process-content] a')).toBeNull();
  });

  it('Bash 输出进转录时标明 plain，不让渲染层事后再猜', () => {
    const state = applyFrame(
      emptyTranscript(),
      eventFrame(1, {
        type: 'tool.started',
        callId: 'c1',
        name: 'Bash',
        text: 'curl 200',
      }),
    );
    expect(state.rows[0]?.detailKind).toBe('plain');
  });
});

/** 中性合成 owner 的键控清单卡：转录里一张通用 `PresentationCard`（硬切 C4 之后的形态）。 */
function cardRows(
  cards: readonly { readonly items: readonly FixtureItem[]; readonly expanded?: boolean }[],
) {
  return rowsOfFrames(
    cards.map((card, index) =>
      cardFrameOf(index + 1, {
        key: 'run:r1',
        items: card.items,
        ...(card.expanded === undefined ? {} : { initiallyExpanded: card.expanded }),
      }),
    ),
  );
}

function renderPane(rows: readonly GuiRow[]): void {
  render(
    <TranscriptPane
      transcript={{ rows, lastSeq: rows.length, seen: new Set<string>() }}
      session={undefined}
    />,
  );
}

describe('插件清单卡', () => {
  it('同一把键后到的帧整张替换先到的那张，转录里只有一张卡', () => {
    renderPane(
      cardRows([
        { items: [{ key: 'item:1', label: '注册插件', mark: 'running' }] },
        {
          items: [
            { key: 'item:1', label: '注册插件', mark: 'done' },
            { key: 'item:2', label: '写测试', mark: 'running' },
          ],
        },
      ]),
    );
    expect(document.querySelectorAll('[data-dock-card-targets]')).toHaveLength(1);
    expect(
      [...document.querySelectorAll('[data-presentation-item]')].map((node) =>
        node.getAttribute('data-mark'),
      ),
    ).toEqual(['done', 'running']);
  });

  it('描述符要求初始收起时收起，点开后条目出现', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderPane(
      cardRows([{ items: [{ key: 'item:1', label: '写测试', mark: 'done' }], expanded: false }]),
    );
    expect(document.querySelector('[data-presentation-item]')).toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelectorAll('[data-presentation-item]')).toHaveLength(1);
  });

  it('条目标题里的专家引用画成 mention 芯片，不是原文', () => {
    renderPane(
      cardRows([
        {
          items: [
            { key: 'item:s1', label: '@expert{reviewer} 检查一个地铁牌', mark: 'pending' },
            { key: 'item:e1', label: '@expert{writer} 华为调研', mark: 'pending' },
          ],
        },
      ]),
    );
    const ids = [...document.querySelectorAll('[data-mention-kind="expert"]')].map((node) =>
      node.getAttribute('data-mention-id'),
    );
    expect(ids).toEqual(['reviewer', 'writer']);
    expect(document.body.textContent?.includes('@expert{')).toBe(false);
  });
});
