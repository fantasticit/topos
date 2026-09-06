/**
 * **诊断页里的提及要画成芯片，不能摆原始语法。**
 *
 * 用户在输入框里 `@` 出来的东西，落进日志的是**序列化形式**
 * （`@file{uploads/image.png|image.png}`）。转录那一侧一直用 `MentionText` 把它还原成
 * 一枚写着 `image.png` 的芯片，而回放这一页漏接了——于是同一句话在两个页面上长得
 * 完全不同：一边是芯片，一边是一串大括号加竖线的语法。
 *
 * 两处都要：条目行（`ReplayEntryRow`）与会话芯片上的标题（`ReplayCenter`），
 * 后者取的就是用户说的第一句话，因此同样可能带提及。
 */
import { cleanup, render } from '@testing-library/react';
import type { ReplayEntry } from '@topos/core/observability';
import { afterEach, describe, expect, it } from 'vitest';

import { replayEntryViewOf } from '@/features/diagnostics/model/session-replay-view.js';
import { ReplayEntryRow } from '@/features/diagnostics/ui/ReplayEntryRow.js';

afterEach(cleanup);

const MENTION = '@file{uploads/image.png|image.png}';

function userEntry(text: string): ReplayEntry {
  return { seq: 4, kind: 'user', text, attachments: 0 };
}

function chips(): readonly Element[] {
  return [...document.querySelectorAll('[data-mention-kind]')];
}

describe('回放条目里的提及', () => {
  it('画成芯片，摆的是标签而不是那串语法', () => {
    render(<ReplayEntryRow entry={userEntry(`${MENTION} 图中是什么`)} />);

    const [chip] = chips();
    expect(chip?.getAttribute('data-mention-kind')).toBe('file');
    expect(chip?.textContent).toBe('image.png');
    // 那串语法一个字都不许露在屏幕上。
    expect(document.body.textContent).not.toContain('@file{');
  });

  it('提及之外的话原样留着', () => {
    render(<ReplayEntryRow entry={userEntry(`${MENTION} 图中是什么`)} />);

    expect(document.body.textContent).toContain('图中是什么');
  });

  /**
   * **不给点击**：这一行在诊断页上，点开一份文件不是它的活。给了的话
   * `MentionChip` 会挂上 `role="button"`，于是一行摘要里多出一个按下去什么都不
   * 发生的按钮。
   */
  it('不带点击语义', () => {
    render(<ReplayEntryRow entry={userEntry(MENTION)} />);

    expect(chips()[0]?.getAttribute('role')).toBeNull();
  });

  it('没有提及的那些一个芯片都不长', () => {
    render(<ReplayEntryRow entry={userEntry('就是一句普通的话')} />);

    expect(chips()).toHaveLength(0);
  });
});

describe('一行摘要的截断不切开提及', () => {
  /**
   * 摘要上限是 96 字，而这串语法本身 35 字。按字符数硬切的话，切点落进大括号里就会
   * 得到 `@file{uploads/ima…`——**一段再也解析不出来的残句**，芯片没了，露出来的是
   * 实现细节。所以提及段要么整个留下、要么整个不要。
   */
  it('切点落在提及中间时，整处提及一起不要，不留半截语法', () => {
    // 90 字正文 + 标签 9 字 = 99，刚好越过 96 那条线：正文装得下，提及装不下。
    const detail = replayEntryViewOf(userEntry(`${'话'.repeat(90)}${MENTION}`)).detail;

    /*
     * **判据是"一个 `@` 都不许剩"**，不是"不含 `@file{`"。
     *
     * 后者没有区分力：照着字符数切一刀会得到 `@file`（花括号在第 6 位之外），
     * 而那串东西一样解析不出芯片、一样把实现细节露在屏幕上。实测过——把"提及段
     * 切不得"那一行改掉，用 `@file{` 当判据的版本照样全绿。
     */
    expect(detail).not.toContain('@');
    expect(detail.endsWith('…')).toBe(true);
  });

  /**
   * 长度按**显示长度**算：提及按它的标签（`image.png`，9 字），不按那 35 字的语法。
   * 按语法算的话，一句带三处提及的话会因为那些看不见的字符被提前砍掉大半。
   */
  it('装得下就整处留着，且不因为语法长而被提前砍掉', () => {
    const detail = replayEntryViewOf(userEntry(`${MENTION} 图中是什么`)).detail;

    expect(detail).toContain(MENTION);
    expect(detail).toContain('图中是什么');
  });
});
