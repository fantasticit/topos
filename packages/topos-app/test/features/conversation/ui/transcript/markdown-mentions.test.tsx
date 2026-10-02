import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(cleanup);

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
  it('段落里的专家与文件引用画成芯片', () => {
    renderAssistant('@expert{writer} 调研\n\n@file{notes|notes.md} 资料');
    expect(document.querySelector('[data-mention-kind="expert"]')).not.toBeNull();
    expect(document.querySelector('[data-mention-kind="file"]')).not.toBeNull();
  });

  it('行内 code 包着的引用也画成芯片', () => {
    renderAssistant('`@expert{writer}`');
    expect(document.querySelector('[data-mention-kind="expert"]')).not.toBeNull();
  });

  it('围栏代码块里的引用保持源码', () => {
    renderAssistant('```\n@expert{writer}\n```\n');
    expect(document.querySelector('[data-mention-kind="expert"]')).toBeNull();
  });
});
