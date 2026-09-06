/**
 * **认不出的事件，把本体原样摆出来。**
 *
 * ## 为什么要有这一条
 *
 * 用户报的原话：Windows、完全访问模式下，助手回复里渲染出一个警告图标加两个
 * `$unknown`，**"这个问题无法 debug"**——屏幕上除了这两个词什么都没有，日志里也没有
 * （帧不落盘）。他要的是：不能识别的直接把消息本体渲染出来，将来能快速定位。
 *
 * 那次的根因在宿主一侧（逃生舱事件没换回线上形状就发了出去，见
 * `topos-host` 的 `wire-escape-hatch.test.ts`），已经从源头修掉。**这一条是第二道防线**：
 * 源头修好之后，"界面收到一个自己认不出的东西"仍然会发生——插件是运行时装进来的，
 * 协议还会往上抬次版本。那时屏幕上必须留下**足够定位的东西**，而不是一个类型名。
 *
 * 判据不断言文案，只断言**本体到没到屏幕上**：能不能从这一行读出那个事件里带的东西。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(() => {
  cleanup();
});

function foreignFrame(event: Record<string, unknown>): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: { type: '$unknown', unknownType: event.type, payload: event },
  } as unknown as ServerFrame;
}

function rowOf(event: Record<string, unknown>): GuiRow {
  const state = applyFrame(emptyTranscript(), foreignFrame(event));
  const row = state.rows[0];
  if (row === undefined) {
    throw new Error('认不出的事件一行都没画出来');
  }
  return row;
}

describe('认不出的事件', () => {
  it('本体进正文：那些字段读得出来', () => {
    const text = rowOf({ type: 'topos.something.odd', stage: '第三步', attempt: 7 }).text ?? '';

    expect([text.includes('stage'), text.includes('第三步'), text.includes('7')]).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('它自己声明的类型也要在，那是拿去搜的那个词', () => {
    const text = rowOf({ type: 'topos.something.odd', stage: '第三步' }).text ?? '';

    expect(text.includes('topos.something.odd')).toBe(true);
  });

  /**
   * **有 `message` 时它排在最前面，但本体照样带上。**
   *
   * `message` 是插件写给人看的那句话，先给人看；而排障要的是本体——两者不是二选一，
   * 此前的实现在有 `message` 时就把本体整个丢了。
   */
  it('有给人看的那句话时，它在最前面，本体仍然跟着', () => {
    const text = rowOf({ type: 'topos.x.y', message: '第三步失败了', code: 'E_ODD' }).text ?? '';

    expect([text.startsWith('第三步失败了'), text.includes('E_ODD')]).toEqual([true, true]);
  });

  /**
   * **本体过长要截断，并且说出来自己截断了。**
   *
   * 一条带着几百 KB base64 的事件会把整屏正文挤没；而"看起来完整、其实少了一半"
   * 比截断更坏——排障的人会照着一份残缺的 JSON 去推断。
   */
  it('本体过长时只摆一部分，并说得出完整有多长', () => {
    const row = rowOf({ type: 'topos.x.y', blob: 'A'.repeat(20_000) });
    const text = row.text ?? '';

    expect(text.length).toBeLessThan(2_500);
    /*
     * **判据是"说不说得出真实长度"，不是那句话怎么写**（本仓禁止断言文案）。
     * 它守的正是"看起来完整、其实少了一半"与"明说自己只摆了一部分"的那个区别：
     * 少了这一条，排障的人会照着一份残缺的 JSON 去推断。
     */
    const numbers = [...text.matchAll(/\d+/gu)].map((one) => Number(one[0]));
    expect(numbers.some((one) => one > 20_000)).toBe(true);
  });

  /**
   * **自带呈现描述的那条路不受影响**：它是"认得出"的一档，画卡片，不倒本体。
   */
  it('自带呈现描述的照旧画卡片', () => {
    const row = rowOf({
      type: 'topos.x.y',
      display: { kind: 'list', title: '任务清单' },
    });

    expect([row.kind, row.view === undefined]).toEqual(['view', false]);
  });
});

/**
 * **画到屏幕上那一半**。
 *
 * 上面几条都停在模型层（`GuiRow.text`）。而这条修复要解决的是"用户看得见什么"——
 * 全仓此前**没有任何一条用例渲染过认不出的那种行**，也就是说它的用户可见那一半
 * 从头到尾没被验证过。
 *
 * **有一件事这一层守不住，如实记**：正文里那几个换行要靠 `.noticeText` 的
 * `white-space: pre-wrap` 才在屏幕上成立，而 CSS Modules 在 jsdom 里只是一个类名
 * 代理——那条规则测不到。这里能守的是**本体到没到 DOM 里**，那是"能不能复制走去
 * 定位"的全部前提。
 */
describe('认不出的事件画到屏幕上', () => {
  function paneWith(event: Record<string, unknown>): TranscriptState {
    return applyFrame(emptyTranscript(), foreignFrame(event));
  }

  it('本体进了 DOM，抄得走', () => {
    render(
      <TranscriptPane
        transcript={paneWith({ type: 'topos.something.odd', stage: '第三步', attempt: 7 })}
        session={undefined}
      />,
    );

    const body = document.querySelector('[data-row="unknown"]')?.textContent ?? '';
    expect([body.includes('stage'), body.includes('第三步'), body.includes('7')]).toEqual([
      true,
      true,
      true,
    ]);
  });
});
