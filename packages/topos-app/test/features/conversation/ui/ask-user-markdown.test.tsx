/**
 * 向用户提问的正文**是模型写的 markdown**，不是一行纯文本。
 *
 * 模型问东西时会列选项、给代码片段、加粗关键词——原样塞进 `<p>` 之后，用户读到的
 * 是一堆 `**`、`-`、反引号。转录里的助手正文早就走渲染器了，唯独"等你回答"的那张卡
 * 没走，而那正是最需要读清楚的一屏。
 *
 * 判据是**结构**：加粗解析成 Streamdown 的 `[data-streamdown="strong"]`、围栏解析成
 * `<pre>`。不断言文案，也不断言样式。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
import { ComposerChoiceCard } from '@/features/conversation/ui/requests/ComposerChoiceCard.js';
import { RequestCard } from '@/features/conversation/ui/requests/RequestCard.js';

const PROMPT = '要不要**现在**改？\n\n```ts\nconst a = 1;\n```';
const PARAGRAPH_PROMPT = '第一段\n\n第二段';

afterEach(() => {
  cleanup();
});

function inputRow(prompt = PROMPT): GuiRow {
  return {
    id: 'r1',
    kind: 'request',
    seq: 1,
    frozen: false,
    requestType: 'input',
    callId: 'c1',
    preview: prompt,
  };
}

describe('提问正文按 markdown 渲染', () => {
  it('转录里的提问卡片解析加粗与围栏', () => {
    render(<RequestCard row={inputRow()} />);

    const host = document.querySelector('[data-request-prompt]');
    expect(host?.querySelector('[data-streamdown="strong"]')).not.toBeNull();
    expect(host?.querySelector('pre')).not.toBeNull();
  });

  it('输入框上方的选项卡片同样解析', () => {
    render(
      <ComposerChoiceCard
        pendingId="p1"
        prompt={PROMPT}
        choices={[
          { id: 'yes', label: '改' },
          { id: 'no', label: '不改' },
        ]}
        onAction={() => undefined}
      />,
    );

    const host = document.querySelector('[data-answer-prompt]');
    expect(host?.querySelector('[data-streamdown="strong"]')).not.toBeNull();
    expect(host?.querySelector('pre')).not.toBeNull();
  });

  it('提问正文仍保留 GFM 表格解析', () => {
    const table = '| A | B |\n| - | - |\n| 1 | 2 |';
    render(
      <ComposerChoiceCard
        pendingId="p-table"
        prompt={table}
        choices={[{ id: 'continue', label: '继续' }]}
        onAction={() => undefined}
      />,
    );

    expect(document.querySelector('[data-answer-prompt] table')).not.toBeNull();
  });

  it('输入框上方把结构化段落渲染为两个段落', () => {
    render(
      <ComposerChoiceCard
        pendingId="p2"
        prompt={PARAGRAPH_PROMPT}
        choices={[{ id: 'continue', label: '继续' }]}
        onAction={() => undefined}
      />,
    );

    expect(document.querySelector('[data-answer-prompt]')?.querySelectorAll('p')).toHaveLength(2);
  });

  it('转录里的提问卡片同样渲染结构化段落', () => {
    render(<RequestCard row={inputRow(PARAGRAPH_PROMPT)} />);

    expect(document.querySelector('[data-request-prompt]')?.querySelectorAll('p')).toHaveLength(2);
  });

  it('链接型提问卡片同样渲染结构化段落', () => {
    render(
      <ComposerAnswer
        pending={{
          id: 'p-url',
          request: {
            type: 'input',
            prompt: PARAGRAPH_PROMPT,
            url: 'https://127.0.0.1/authorize',
          },
        }}
        onAnswer={() => undefined}
      />,
    );

    expect(document.querySelector('[data-answer-url-prompt]')?.querySelectorAll('p')).toHaveLength(
      2,
    );
  });
});
