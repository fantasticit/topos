/**
 * Markdown 片段的 ink 呈现。
 *
 * 解析在 `markdown.ts`（纯函数、可单测）；这里只负责把 span 画成 Text。
 */
import { Text } from 'ink';
import type { ReactElement } from 'react';

import { parseMarkdownLine } from './markdown.js';
import type { MdSpan } from './markdown.js';

function SpanView({ span }: { readonly span: MdSpan }): ReactElement {
  if (span.kind === 'bold') {
    return <Text bold={true}>{span.text}</Text>;
  }
  if (span.kind === 'code') {
    return (
      <Text color="cyan" bold={true}>
        {span.text}
      </Text>
    );
  }
  return <Text>{span.text}</Text>;
}

/** 一行 Markdown → 若干带样式的 Text（可嵌进同一行的 Box）。 */
export function MarkdownLine({ text }: { readonly text: string }): ReactElement {
  const spans = parseMarkdownLine(text);
  return (
    <Text>
      {spans.map((span, index) => (
        <SpanView key={`${span.kind}-${String(index)}-${span.text.slice(0, 12)}`} span={span} />
      ))}
    </Text>
  );
}
