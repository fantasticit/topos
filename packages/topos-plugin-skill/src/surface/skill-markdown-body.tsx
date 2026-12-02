import type { ReactNode } from 'react';
import { defaultRehypePlugins, Streamdown, type StreamdownProps } from 'streamdown';
import { MarkdownLink } from '@topos/ui/shared/ui/MentionText.js';
import { relativeFile } from './reader-session.js';

/**
 * 技能正文里常有指向包内其他文件的相对链接（`svg/page.md`）。它们在这里没有可跳转的目标，
 * 渲染器默认的处理是把链接换成一个尾随「[blocked]」的标记，那是内部标记，不该露给用户。
 * 改成 `text-only`：保留链接文字、去掉标记，被拦截的链接仍然不可跳转，放行范围一点没动。
 */
const [harden, hardenOptions] = defaultRehypePlugins['harden'] as [
  unknown,
  Record<string, unknown>,
];
const REHYPE_PLUGINS = Object.values({
  ...defaultRehypePlugins,
  harden: [harden, { ...hardenOptions, allowedLinkPrefixes: ['*'], linkBlockPolicy: 'text-only' }],
}) as NonNullable<StreamdownProps['rehypePlugins']>;

/**
 * 技能说明是已经落盘的静态文档，不需要转录专用的流式分段、Shiki 或 Mermaid。
 * 只接 Markdown 语义与安全清洗，避免第一次打开详情时把数兆字节渲染器塞进插件界面。
 */
export function SkillMarkdownBody(props: {
  readonly text: string;
  readonly imagePolicy?: 'text-only';
  readonly currentPath?: string;
  readonly files?: readonly string[];
  readonly onFile?: (file: string) => void;
}): ReactNode {
  const components: NonNullable<StreamdownProps['components']> = {
    a: ({ href, children, ...rest }) => {
      const file = relativeFile(props.currentPath ?? '', href ?? '', props.files ?? []);
      if (file !== undefined && props.onFile !== undefined) {
        return (
          <button type="button" className="skill-inline-link" onClick={() => props.onFile?.(file)}>
            {children}
          </button>
        );
      }
      if (!/^(https?:|mailto:)/iu.test(href ?? '')) {
        return <span>{children}</span>;
      }
      return (
        <MarkdownLink {...rest} href={href}>
          {children}
        </MarkdownLink>
      );
    },
  };
  if (props.imagePolicy === 'text-only') {
    components.img = ({ alt }) => <span>{typeof alt === 'string' ? alt : '图片内容未加载'}</span>;
  }
  return (
    <Streamdown
      className="markdown-flow"
      mode="static"
      parseIncompleteMarkdown={false}
      controls={false}
      lineNumbers={false}
      components={components}
      rehypePlugins={REHYPE_PLUGINS}
    >
      {props.text}
    </Streamdown>
  );
}
