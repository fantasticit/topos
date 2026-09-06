/**
 * 助理正文里的 `@skill{id}` **必须画成 mention 芯片**。
 *
 * 芯片本来就有（用户气泡、编辑器），但助手走 Streamdown：mention 要么当普通字，
 * 要么被 markdown 收成行内 code（等宽、几乎看不见底）。用户看见的就是原文
 * `@skill{grill-me}`——以为已有的芯片坏了。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(() => {
  cleanup();
});

function renderAssistant(text: string): void {
  render(
    <TranscriptPane
      transcript={{
        lastSeq: 1,
        seen: new Set<string>(),
        rows: [{ id: 'a', kind: 'text', frozen: true, seq: 1, text }],
      }}
      session={undefined}
    />,
  );
}

describe('助理正文里的 mention', () => {
  it('段落里的 @skill / @expert 画成芯片', () => {
    renderAssistant('@skill{grill-me} 做一个地铁牌\n\n@expert{writer} 华为调研');
    expect(
      document.querySelector(
        '[data-role="assistant"] [data-mention-kind="skill"][data-mention-id="grill-me"]',
      ),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[data-role="assistant"] [data-mention-kind="expert"][data-mention-id="writer"]',
      ),
    ).not.toBeNull();
  });

  it('行内 code 包着的 @skill{id} 也画成芯片，不当等宽原文', () => {
    renderAssistant('`@skill{fireworks-tech-graph}`');
    expect(
      document.querySelector(
        '[data-role="assistant"] [data-mention-kind="skill"][data-mention-id="fireworks-tech-graph"]',
      ),
    ).not.toBeNull();
  });

  it('围栏代码块里的 @skill{id} 保持源码，不拆成芯片', () => {
    renderAssistant('```\n@skill{grill-me}\n```\n');
    expect(document.querySelector('[data-mention-kind="skill"]')).toBeNull();
  });
});
