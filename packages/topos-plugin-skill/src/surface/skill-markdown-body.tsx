import type { ReactNode } from 'react';
import { Streamdown } from 'streamdown';
import { MarkdownLink } from '@topos/ui/shared/ui/MentionText.js';

const COMPONENTS = { a: MarkdownLink };

/**
 * 技能说明是已经落盘的静态文档，不需要转录专用的流式分段、Shiki 或 Mermaid。
 * 只接 Markdown 语义与安全清洗，避免第一次打开详情时把数兆字节渲染器塞进插件界面。
 */
export function SkillMarkdownBody(props: { readonly text: string }): ReactNode {
  return (
    <Streamdown
      className="markdown-flow"
      mode="static"
      parseIncompleteMarkdown={false}
      controls={false}
      lineNumbers={false}
      components={COMPONENTS}
    >
      {props.text}
    </Streamdown>
  );
}
