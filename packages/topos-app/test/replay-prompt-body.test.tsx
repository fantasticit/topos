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
 * 三件事各有一条：**点开之前不渲染正文**（几千字白挂在 DOM 上）、**摆出来的是正文本身**、
 * **截过就说清截了多少**。第三条与工具入参那一侧一字不差（`toolInputViewOf`）：
 * 偷偷截断的下场是用户以为自己读到了全部，而排障恰恰要看被截掉的那一半在不在。
 */
import type { ReplayEntry } from '@topos/core/observability';
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ReplayEntryRow } from '@/ReplayEntryRow.js';
import { replayEntryBodyOf, SYSTEM_PROMPT_LIMIT } from '@/session-replay-view.js';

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

  it('超过上限只摆前一段，并把原长带回来', () => {
    const text = 'y'.repeat(SYSTEM_PROMPT_LIMIT + 500);

    const body = replayEntryBodyOf(promptEntry(text));

    expect(body?.text).toHaveLength(SYSTEM_PROMPT_LIMIT);
    expect(body?.chars).toBe(SYSTEM_PROMPT_LIMIT + 500);
    expect(body?.truncated).toBe(true);
  });

  /** 一条正文都没有的提示词是坏日志，给一个空折叠区只是碍事。 */
  it('空正文没有可展开的东西', () => {
    expect(replayEntryBodyOf(promptEntry(''))).toBeUndefined();
  });

  /**
   * **别的档不长这个口子。**
   *
   * 这一次修的是用户报的那一条；把展开口撒到每一档上是另一件事，要单独决定
   * （记忆注入、压缩摘要各有各的长度分布）。这条断言把范围钉死，免得悄悄扩散。
   */
  it('助手那一档没有展开口', () => {
    const entry: ReplayEntry = { seq: 2, kind: 'assistant', text: '好的', toolCalls: [] };

    expect(replayEntryBodyOf(entry)).toBeUndefined();

    render(<ReplayEntryRow entry={entry} />);

    expect(document.querySelector('[data-replay-body]')).toBeNull();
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

  it('截过就说清截了多少——原长与摆出来的长度都在', async () => {
    const text = 'w'.repeat(SYSTEM_PROMPT_LIMIT * 2);
    render(<ReplayEntryRow entry={promptEntry(text)} />);

    await expand();

    expect(bodyNode()?.getAttribute('data-body-truncated')).toBe('true');
    expect(bodyNode()?.getAttribute('data-body-chars')).toBe(String(text.length));
    expect(bodyNode()?.textContent).toHaveLength(SYSTEM_PROMPT_LIMIT);
    // 截断这件事必须有一句话说出来，不能只体现在 `data-*` 上。
    expect(document.querySelector('[data-replay-body-note]')).not.toBeNull();
  });

  it('再点一次收起来——几千字不该一直挂在 DOM 上', async () => {
    render(<ReplayEntryRow entry={promptEntry('q'.repeat(REPORTED_CHARS))} />);

    await expand();
    expect(bodyNode()).not.toBeNull();

    await expand();
    expect(bodyNode()).toBeNull();
  });
});
