/**
 * **被接管的那次打开，过程里那一行说的是人话；没被接管的原样显示**
 * （`topos-preview-open-url` D4，spec 场景 2）。
 *
 * ## 判据是"接管有没有发生"，不是"这是不是那种命令"
 *
 * 第一版只看命令文本，独立评审实测证伪：接管还有两个界面够不着的前提——这次运行得是
 * 某条会话的当前运行，且得有客户端正看着那条会话。派生运行（子代理、成员）两条都不满足，
 * 命令**真的执行了**、系统浏览器真的弹出来了，而那一行照样写着「已在预览区打开」。
 *
 * 真相只在宿主那边，它留在替代结果的开头（`OPENED_IN_PREVIEW_MARK`，两端读同一份常量）。
 */
import { describe, expect, it } from 'vitest';

import { openedInPreviewText } from '@topos/core/protocol';

import {
  pageOpenedSummaryOf,
  withPageOpenedSummary,
} from '@/features/conversation/model/transcript/tool-input.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const URL = 'http://127.0.0.1:56417/?doc=demo';
const OPEN = 'open http://127.0.0.1:56417/?doc=demo';

describe('被接管的那次打开在过程里怎么显示', () => {
  it('接管发生过：说成人话，并带着地址', () => {
    const summary = pageOpenedSummaryOf(OPEN, openedInPreviewText(URL));

    expect(summary).toContain('127.0.0.1:56417');
    expect(summary).not.toContain('open http');
  });

  /**
   * **这一条是这份用例存在的理由。** 命令长得一模一样，但宿主没有接管（派生运行、
   * 或者没人看着那条会话）——浏览器真的弹出来了，这一行必须照实说。
   */
  it('命令一样但没接管：原样显示', () => {
    expect(pageOpenedSummaryOf(OPEN, '')).toBe(OPEN);
    expect(pageOpenedSummaryOf(OPEN, undefined)).toBe(OPEN);
    expect(pageOpenedSummaryOf(OPEN, '正在打开…')).toBe(OPEN);
  });

  it('接管了但命令截断到认不出地址：原样显示，不硬造', () => {
    expect(pageOpenedSummaryOf('open http://127.0.0.…', openedInPreviewText(URL))).toBe(
      'open http://127.0.0.…',
    );
  });

  it('别的命令照旧显示原始命令', () => {
    for (const command of ['git status', 'open https://notlocalhost/', 'curl http://127.0.0.1/']) {
      expect(pageOpenedSummaryOf(command, openedInPreviewText(URL))).toBe(command);
    }
  });

  /**
   * **接线**：改写真的作用在构造出来的那一行上，而不是一个没人调的纯函数
   * （`rules/tdd-workflow.md` 的 Wire——本仓出过"有实现、有用例、全仓零调用者"的事故）。
   */
  it('作用在真的那一行上', () => {
    const row = {
      id: 'r1',
      kind: 'tool',
      frozen: true,
      summary: OPEN,
      preview: openedInPreviewText(URL),
    } as GuiRow;

    expect(withPageOpenedSummary(row).summary).toContain('127.0.0.1:56417');
    expect(withPageOpenedSummary({ ...row, preview: '' }).summary).toBe(OPEN);
  });
});
