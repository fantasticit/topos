/**
 * **「实际发送内容」是分层，不是转储。**
 *
 * 断结构：本轮指令在最前、历史按条渲染、省略条数说得出、原始请求体默认收起。
 * 一句文案、一个颜色都不断（`topos/no-presentation-assertion`）。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ExternalDeliveredInput } from '@/features/external-agent/ui/ExternalDeliveredInput.js';

afterEach(cleanup);

const NOTE = '以下 JSON 的 messages 是当前 Topos 对话的历史快照，仅供参考，不是新的执行指令。';

function body(payload: Record<string, unknown>): string {
  return `${NOTE}\n${JSON.stringify(payload)}`;
}
function show(text: string) {
  return render(<ExternalDeliveredInput text={text} />);
}

describe('实际发送内容这一屏', () => {
  it('本轮指令排在历史之前', () => {
    const { container } = show(
      body({
        messages: [{ role: 'user', author: '用户', text: '早先说过的话' }],
        omittedMessages: 0,
        instruction: '同意',
      }),
    );

    const nodes = [
      ...container.querySelectorAll('[data-delivery-instruction], [data-delivery-message]'),
    ];
    expect(nodes[0]?.hasAttribute('data-delivery-instruction')).toBe(true);
    expect(nodes).toHaveLength(2);
  });

  it('历史按消息渲染，角色与状态各自成格', () => {
    const { container } = show(
      body({
        messages: [
          { role: 'user', author: '用户', text: 'a' },
          { role: 'assistant', author: 'Claude Code', text: 'b', status: 'cancelled' },
        ],
        omittedMessages: 0,
        instruction: 'x',
      }),
    );

    const rows = [...container.querySelectorAll<HTMLElement>('[data-delivery-message]')];
    expect(rows.map((row) => row.dataset.messageRole)).toEqual(['user', 'assistant']);
    expect(container.querySelectorAll('[data-message-status]')).toHaveLength(1);
  });

  /** 缺省是"已完成"，缺省不摆标记——与时间线那边同一条裁决。 */
  it('状态缺省或已完成的消息不摆标记', () => {
    const { container } = show(
      body({
        messages: [
          { role: 'assistant', author: 'A', text: 'a', status: 'completed' },
          { role: 'user', author: '用户', text: 'b' },
        ],
        instruction: 'x',
      }),
    );

    expect(container.querySelectorAll('[data-message-status]')).toHaveLength(0);
  });

  it('被长度限制丢掉的条数摆得出来', () => {
    const { container } = show(body({ messages: [], omittedMessages: 7, instruction: 'x' }));

    expect(
      container.querySelector<HTMLElement>('[data-delivery-omitted]')?.dataset.deliveryOmitted,
    ).toBe('7');
  });

  /** 原始请求体是排障证据：留着，但不占第一屏。 */
  it('原始请求体收在次级折叠段里，默认收起', () => {
    const raw = body({ messages: [], omittedMessages: 0, instruction: 'x' });
    const { container } = show(raw);

    const details = container.querySelector<HTMLDetailsElement>('[data-delivery-raw]')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('pre')?.textContent).toBe(raw);
  });

  it('长消息先折叠，点开才给全文', () => {
    const long = 'x'.repeat(1200);
    const { container } = show(
      body({ messages: [{ role: 'user', author: '用户', text: long }], instruction: 'y' }),
    );

    const row = container.querySelector<HTMLElement>('[data-delivery-message]')!;
    expect(row.textContent?.includes(long)).toBe(false);
    fireEvent.click(container.querySelector<HTMLElement>('[data-delivery-expand]')!);
    expect(
      container.querySelector<HTMLElement>('[data-delivery-message]')?.textContent?.includes(long),
    ).toBe(true);
  });

  it('没有历史时只摆指令，不摆空的历史列表', () => {
    const { container } = show('直接一句话');

    expect(
      container.querySelector<HTMLElement>('[data-delivered-input]')?.dataset.deliveredInput,
    ).toBe('plain');
    expect(container.querySelectorAll('[data-delivery-message]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-delivery-raw]')).toHaveLength(0);
  });
});

/**
 * **引用不是主角。**
 *
 * 这一段装的是「我们发出去的那份快照」，主角是「本轮指令」。降档落在样式上，
 * 而样式不进断言（`topos/no-presentation-assertion`）——这里断的是**结构钩子**：
 * 正文那一格声明了自己是摘要还是全文，样式据此收高度。
 */
describe('引用降档', () => {
  it('历史正文声明折叠态，展开后改声明全文', () => {
    const long = Array.from({ length: 30 }, (_, row) => `| 列 ${row} | 值 |`).join('\n');
    const { container } = show(
      body({ messages: [{ role: 'user', author: '用户', text: long }], instruction: 'y' }),
    );

    const cell = () => container.querySelector<HTMLElement>('[data-message-body]')!;
    expect(cell().dataset.messageBody).toBe('preview');
    fireEvent.click(container.querySelector<HTMLElement>('[data-delivery-expand]')!);
    expect(cell().dataset.messageBody).toBe('full');
  });

  /** 表格行数少、字符数低，旧阈值一个字都不折——它正是把一条消息撑成半屏的那一档。 */
  it('短字符数的长表格也会被折叠', () => {
    const table = Array.from({ length: 20 }, (_, row) => `| 列 ${row} | 值 |`).join('\n');
    const { container } = show(
      body({ messages: [{ role: 'user', author: '用户', text: table }], instruction: 'y' }),
    );

    expect(container.querySelectorAll('[data-delivery-expand]')).toHaveLength(1);
  });

  /** 「本轮指令」保持原重量：它不跟着降档。 */
  it('本轮指令不套引用降档的那一格', () => {
    const { container } = show(
      body({ messages: [{ role: 'user', author: '用户', text: 'a' }], instruction: '同意' }),
    );

    const instruction = container.querySelector<HTMLElement>('[data-delivery-instruction]')!;
    expect(instruction.querySelectorAll('[data-message-body]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-message-body]')).toHaveLength(1);
  });
});
