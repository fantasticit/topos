import type { ReactNode } from 'react';
import { Streamdown } from 'streamdown';
import { createCodePlugin } from '@streamdown/code';
import { createMermaidPlugin } from '@streamdown/mermaid';
import 'streamdown/styles.css';

import { useColorScheme } from './use-scheme.js';

/**
 * 转录里的 markdown。
 *
 * 三样东西是**接线**，不是装饰：
 *
 *  1. **代码高亮**（`@streamdown/code`，内核是 Shiki）。此前这里用一个自制的 `pre`
 *     顶掉了 Streamdown 的代码块，于是满屏代码全是同一种灰——那次改动要解决的是
 *     "短代码下面空出 200px"，代价却是把高亮一起丢了。空白那件事现在由
 *     `app-transcript.module.css` 里那条 `contain-intrinsic-size` 覆盖治住。
 *  2. **Mermaid 图**（`@streamdown/mermaid`）。模型画流程图、时序图用的就是它，
 *     不接的话用户看到的是一段 `graph TD` 源码。
 *  3. **两套主题跟着界面走**。Shiki 一次出两套色（亮/暗都写进 token 的行内样式），
 *     Mermaid 只认一个 `theme`——所以它必须知道现在是哪一套，而这个事实在根节点的
 *     `data-scheme` 上（`useColorScheme`）。
 *
 * 插件实例**建在模块级**：它们内部各自缓存高亮器与 mermaid 实例，每次渲染重建一个
 * 等于把缓存扔掉，一屏十几个代码块就会重复初始化十几次。
 */
const CODE_PLUGIN = createCodePlugin({ themes: ['github-light', 'github-dark'] });
const MERMAID_PLUGIN = createMermaidPlugin();

/** 与 `tokens.css` 同一个字体栈：图里的字和正文不该是两种字。 */
const DIAGRAM_FONT = 'var(--font), ui-sans-serif, system-ui, sans-serif';

export function MarkdownBody(props: {
  text: string;
  live: boolean;
  animating?: boolean;
}): ReactNode {
  const dark = useColorScheme() === 'dark';
  return (
    <Streamdown
      mode={props.live ? 'streaming' : 'static'}
      parseIncompleteMarkdown={props.live}
      isAnimating={props.animating === true}
      /*
       * 控件（复制 / 下载 / 全屏）走 Streamdown 自己的那一套，而它按 Tailwind 排版——
       * 本仓库没有 Tailwind，开出来是一排没有边框、没有间距的裸按钮。整轮回复的复制
       * 按钮在转录那一层已经有了。
       */
      controls={false}
      lineNumbers={false}
      plugins={{ code: CODE_PLUGIN, mermaid: MERMAID_PLUGIN }}
      shikiTheme={['github-light', 'github-dark']}
      mermaid={{
        config: {
          theme: dark ? 'dark' : 'default',
          fontFamily: DIAGRAM_FONT,
          /*
           * 图里的字要和正文一个量级。Mermaid 的缺省是 16px，摆在 14px 的正文旁边，
           * 一张时序图会比它要解释的那段话还抢眼。
           */
          themeVariables: { fontSize: '13px' },
          // 图跟着容器宽度走：写死宽度的图在侧栏收起时会横向溢出。
          flowchart: { useMaxWidth: true },
          sequence: {
            useMaxWidth: true,
            actorFontSize: 13,
            messageFontSize: 12,
            noteFontSize: 12,
          },
        },
      }}
    >
      {props.text}
    </Streamdown>
  );
}
