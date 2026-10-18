/**
 * **诊断页里的系统提示词要点得开、看得到正文。**
 *
 * 用户报的现象：回放那一段里，系统提示词那条只有一行「共 4,102 字」——一个字都读不到。
 *
 * ## 正文本来就在
 *
 * `@topos/core/observability` 的 `ReplayEntry` 里，`system-prompt` 这一档**带的是
 * 全文**（`replay.ts` 的 `entryOf`：`text: event.text`），宿主的 `session.replay`
 * 原样回传。缺的从来不是数据，是界面上那个展开口——摘要函数只数了字数。
 *
 * ## 判据
 *
 * 两件事各有一条：**点开之前不渲染正文**（几千字白挂在 DOM 上），**摆出来的是正文
 * 本身、一个字都不少**。
 *
 * ## 这里曾经有一道 8000 字的上限，删掉它是后来的事
 *
 * 那道闸的理由是"整段塞进 DOM 会把这一页顶垮"。顾虑没错，但它早就由另一道闸管着
 * ——正文那一块的高度上限写在 CSS 里，超出的自己滚。两道叠起来的实际后果只有一个：
 * **这一页上唯一读不全的，恰恰是用户点开它想读的那段话**。用户随后报的正是这条
 * （「诊断里展开提示词，只能看前 8000 字，不要截断」）。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReplayEntry } from '@topos/core/observability';
import { afterEach, describe, expect, it } from 'vitest';

import { replayEntryBodyOf } from '@/features/diagnostics/model/session-replay-view.js';
import { ReplayEntryRow } from '@/features/diagnostics/ui/ReplayEntryRow.js';

afterEach(cleanup);

/** 用户实测那一条的长度。 */
const REPORTED_CHARS = 4_102;

function promptEntry(text: string): ReplayEntry {
  return { seq: 1, kind: 'system-prompt', text };
}

function bodyNode(): Element | null {
  return document.querySelector('[data-replay-body-text]');
}

async function expand(): Promise<void> {
  const toggle = document.querySelector('[data-replay-body]');
  if (toggle === null) {
    throw new Error('系统提示词那条上没有展开口');
  }
  await userEvent.click(toggle);
}

describe('回放条目的正文', () => {
  it('系统提示词带得出正文，没到上限就一个字不截', () => {
    const text = 'x'.repeat(REPORTED_CHARS);

    const body = replayEntryBodyOf(promptEntry(text));

    expect(body?.text).toBe(text);
    expect(body?.chars).toBe(REPORTED_CHARS);
    expect(body?.truncated).toBe(false);
  });

  /**
   * **多长都不截。** 一份注入了各类插件内容的系统提示词轻松过万字，而它就是用户点开
   * 这个折叠区要读的东西——从中间切一刀，每一次排障都要从"我看不到后面写了什么"开始。
   */
  it('几万字也一个字不截', () => {
    const text = 'y'.repeat(60_000);

    const body = replayEntryBodyOf(promptEntry(text));

    expect(body?.text).toBe(text);
    expect(body?.chars).toBe(60_000);
    expect(body?.truncated).toBe(false);
  });

  /** 一条正文都没有的提示词是坏日志，给一个空折叠区只是碍事。 */
  it('空正文没有可展开的东西', () => {
    expect(replayEntryBodyOf(promptEntry(''))).toBeUndefined();
  });

  /**
   * **助手那一档不长这个口子。**
   *
   * 判据是"这一条自带一段模型真的读到过、而别处读不到的长文本"。助手消息的正文
   * 就摆在转录里，它不需要第二个入口；而摘要、插件上下文注入、派生运行回报都符合那条判据。
   * 这条断言把范围钉死，免得展开口悄悄撒到每一档上。
   */
  it('助手那一档没有展开口', () => {
    const entry: ReplayEntry = { seq: 2, kind: 'assistant', text: '好的', toolCalls: [] };

    expect(replayEntryBodyOf(entry)).toBeUndefined();

    render(<ReplayEntryRow entry={entry} />);

    expect(document.querySelector('[data-replay-body]')).toBeNull();
  });

  /**
   * **owner 写进描述的正文必须读得全。**
   *
   * 例如顶掉一整段对话的历史摘要：**那段原文此后再也没有别的地方能读到**——列表里只剩
   * 开头 96 字的话，这一页上最需要读全的东西恰恰读不到。平台不认识它是什么，只认通用
   * `presented` 描述里的文本块。
   */
  it('presented 条目的文本块点得开，正文一个字不少', async () => {
    const summary = `[合成前缀。]\n\n${'摘'.repeat(5_000)}`;
    const entry: ReplayEntry = {
      seq: 20,
      kind: 'presented',
      eventType: 'extension',
      extType: 'plugin.p_eA.digest',
      owner: 'p_eA',
      display: { tag: '合成', title: '合成标题', blocks: [{ kind: 'text', text: summary }] },
    };

    expect(replayEntryBodyOf(entry)?.text).toBe(summary);

    render(<ReplayEntryRow entry={entry} />);
    await expand();

    expect(bodyNode()?.textContent).toBe(summary);
  });

  it('点开之前不渲染正文，点开之后摆的是正文本身', async () => {
    const text = `第一行\n${'z'.repeat(REPORTED_CHARS)}`;
    render(<ReplayEntryRow entry={promptEntry(text)} />);

    expect(bodyNode()).toBeNull();

    await expand();

    expect(bodyNode()?.textContent).toBe(text);
    expect(bodyNode()?.getAttribute('data-body-chars')).toBe(String(text.length));
    expect(bodyNode()?.getAttribute('data-body-truncated')).toBe('false');
  });

  /** 上限没了，那句"只摆了前 N 字"的话也就不该再出现——它会是一句谎。 */
  it('长正文照样摆全，且没有"被截断"那句话', async () => {
    const text = 'w'.repeat(20_000);
    render(<ReplayEntryRow entry={promptEntry(text)} />);

    await expand();

    expect(bodyNode()?.getAttribute('data-body-truncated')).toBe('false');
    expect(bodyNode()?.textContent).toHaveLength(20_000);
    expect(document.querySelector('[data-replay-body-note]')).toBeNull();
  });

  it('再点一次收起来——几千字不该一直挂在 DOM 上', async () => {
    render(<ReplayEntryRow entry={promptEntry('q'.repeat(REPORTED_CHARS))} />);

    await expand();
    expect(bodyNode()).not.toBeNull();

    await expand();
    expect(bodyNode()).toBeNull();
  });
});
