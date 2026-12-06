import { useRef, type ReactNode } from 'react';
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import {
  Streamdown,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  parseMarkdownIntoBlocks,
} from 'streamdown';
import 'streamdown/styles.css';
import { unified } from 'unified';

import { useColorScheme } from '../theme/use-scheme.js';
import { MarkdownImage } from './MarkdownImage.js';
import { MarkdownLocalReference } from './MarkdownLocalReference.js';
import { createLazyCodePlugin } from './lazy-code-plugin.js';
import { createLazyMermaidPlugin } from './lazy-mermaid-plugin.js';
import { isFigureParagraph } from './markdown-figure.js';
import { liveSegmentsOf } from './markdown-live-segments.js';
import { BlockMath, InlineMath, isInlineMath } from './markdown-math.js';
import { remarkCurrencyDollar } from './markdown-math-remark.js';
import { LOCAL_REFERENCE_TAG, rehypeLocalReferences } from './markdown-local-references.js';
import {
  remarkAgentLineBreaks,
  remarkDropEmptyCode,
  remarkTrimAutolinks,
} from './markdown-remark.js';
import {
  MarkdownLink,
  MentionInlineCode,
  MentionListItem,
  MentionParagraph,
} from './MentionText.js';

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
// 高亮插件用自己那一份：shiki 核心上色时才加载，理由在 `lazy-code-plugin.ts`。
const CODE_PLUGIN = createLazyCodePlugin({ themes: ['github-light', 'github-dark'] });
// 图表插件用自己那一份：mermaid 本体画图时才加载，理由在 `lazy-mermaid-plugin.ts`。
const MERMAID_PLUGIN = createLazyMermaidPlugin();
/*
 * **传给 `Streamdown` 的非原始值钉成模块常量。**
 *
 * 它的 `memo` 比较器按**引用**比 `shikiTheme` 与 `plugins`。在 JSX 里现写字面量，
 * 那道 memo 就永远不命中：流式输出每来一个 delta，转录里每一条历史回复都整段重新
 * 解析一遍。实测 60 轮的会话每个 delta 重渲 66ms，两处都钉住之后 9ms（只钉一处
 * 仍是 65ms）。用例在 `test/shared/ui/markdown-rerender.test.tsx`。
 */
const SHIKI_THEMES: ['github-light', 'github-dark'] = ['github-light', 'github-dark'];
const LIVE_PLUGINS = {};
/*
 * **定稿的插件表按深浅色各一份。** 两份装的是同一组插件实例，身份各自稳定；Streamdown
 * 的比较器不看 `mermaid` 配置，只看 `plugins` 的身份——只留一份的话，切换深浅色时它
 * 跳过重渲，已经画出来的图停在旧主题（`markdown-mermaid-scheme.test.tsx`）。
 */
/*
 * 块级公式（`$$…$$`，U04）经代码块的自定义渲染器画：只挂在定稿表上，流式中与代码块一样
 * 先显示源码，整轮收场时才渲染——与「流式中代码块不上色」同一条裁决。
 */
const MATH_RENDERERS = [{ language: 'math', component: BlockMath }];
const STATIC_PLUGINS_LIGHT = {
  code: CODE_PLUGIN,
  mermaid: MERMAID_PLUGIN,
  renderers: MATH_RENDERERS,
};
const STATIC_PLUGINS_DARK = {
  code: CODE_PLUGIN,
  mermaid: MERMAID_PLUGIN,
  renderers: MATH_RENDERERS,
};

/**
 * **默认那两条要自己带上。**
 *
 * `remarkPlugins` 不是追加而是**替换**——传了这个属性，Streamdown 自己那份
 * （`gfm` 与 `codeMeta`）就一条都不装了，表格、删除线、任务列表当场全没。
 * 保留默认表。中文强调的分隔符扩展放在 `gfm` 之前，自动链接修剪仍在 `gfm` 之后。
 *
 * 摆在模块级：这个数组每渲染一次新建一个，Streamdown 内部按引用记忆化的那几处
 * （`remarkPlugins` 进了 `Block` 的比较条件）就每帧全部失效。
 */
const REMARK_PLUGINS = [
  remarkCjkFriendly,
  ...Object.values(defaultRemarkPlugins),
  // 公式语法（U04）；紧接着把被误认成公式的金额退回文字，再交给软换行那一条。
  remarkMath,
  remarkCurrencyDollar,
  remarkAgentLineBreaks,
  remarkDropEmptyCode,
  /*
   * **排在 `gfm` 后面**：它收拾的正是 `gfm` 自动链接留下的烂摊子（地址把后面的中文
   * 正文一起吃了），跑在前面就什么都看不到——那时树上还没有 `link` 节点。
   */
  remarkTrimAutolinks,
];

const CJK_EMPHASIS_CLOSE = /\p{P}\*(?=\p{Script=Han})/u;
const STREAMING_MARKDOWN_PARSER = unified()
  .use(remarkParse)
  .use(remarkCjkFriendly)
  .use(Object.values(defaultRemarkPlugins));

interface MarkdownTail {
  readonly type: string;
  readonly children?: readonly MarkdownTail[];
  readonly position?:
    | {
        readonly start: { readonly offset?: number | undefined };
        readonly end: { readonly offset?: number | undefined };
      }
    | undefined;
}

function closesInlineAt(node: MarkdownTail, end: number, types: readonly string[]): boolean {
  if (node.position?.end.offset !== end) {
    return false;
  }
  if (types.includes(node.type)) {
    return true;
  }
  const last = node.children?.at(-1);
  return last !== undefined && closesInlineAt(last, end, types);
}

type RemendOptions = NonNullable<Parameters<typeof Streamdown>[0]['remend']>;
type StreamingOptions = Pick<
  Parameters<typeof Streamdown>[0],
  'remend' | 'parseMarkdownIntoBlocksFn'
>;

interface CompletionStage {
  readonly priority: number;
  readonly suffix: RegExp;
  readonly nodeTypes: readonly string[];
}

const DEFAULT_STREAMING_OPTIONS = {};
const ASTERISK_SUFFIX = /^\*{1,3}$/u;
const EMPHASIS_NODES = ['emphasis', 'strong'];
// remend 1.3.0 只用反引号识别这些阶段的围栏，按阶段判断补出的闭合符是否生效。
const CJK_ITALIC_STAGE = { priority: 41, suffix: ASTERISK_SUFFIX, nodeTypes: EMPHASIS_NODES };
const TILDE_FENCE_STAGES: readonly CompletionStage[] = [
  { priority: 30, suffix: ASTERISK_SUFFIX, nodeTypes: EMPHASIS_NODES },
  { priority: 35, suffix: ASTERISK_SUFFIX, nodeTypes: EMPHASIS_NODES },
  CJK_ITALIC_STAGE,
  { priority: 60, suffix: /^~{1,2}$/u, nodeTypes: ['delete'] },
];

function guardCompletion(stage: CompletionStage): NonNullable<RemendOptions['handlers']> {
  let beforeCompletion = '';
  return [
    {
      name: `recordBeforeCompletion${stage.priority}`,
      priority: stage.priority - 0.5,
      handle(text) {
        beforeCompletion = text;
        return text;
      },
    },
    {
      name: `discardUnusedCompletion${stage.priority}`,
      priority: stage.priority + 0.5,
      handle(repaired) {
        if (
          !repaired.startsWith(beforeCompletion) ||
          !stage.suffix.test(repaired.slice(beforeCompletion.length))
        ) {
          return repaired;
        }
        const parsed = STREAMING_MARKDOWN_PARSER.parse(repaired);
        return closesInlineAt(parsed, repaired.length, stage.nodeTypes)
          ? repaired
          : beforeCompletion;
      },
    },
  ];
}

// 保留三个以上的波浪号，使实际围栏在补全过程中仍是一个 Markdown 代码块。
const TILDE_CODE_PUNCTUATION = /[*_[\]$<`=+.)-]|(?<!~)~{1,2}(?!~)/gu;
const CODE_PUNCTUATION = '*_[]$<`=+.)-~';
const DEFAULT_CODE_PLACEHOLDERS = new Map(
  [...CODE_PUNCTUATION].map((char, index) => [char, String.fromCharCode(0xe000 + index)]),
);
const DEFAULT_PLACEHOLDER_PATTERN = new RegExp(
  `[${[...DEFAULT_CODE_PLACEHOLDERS.values()].join('')}]`,
  'u',
);

interface TextRange {
  readonly start: number;
  readonly end: number;
}

function collectTildeCodeRanges(node: MarkdownTail, source: string, ranges: TextRange[]): void {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (
    node.type === 'code' &&
    start !== undefined &&
    end !== undefined &&
    source.startsWith('~~~', start)
  ) {
    ranges.push({ start, end });
  }
  node.children?.forEach((child) => collectTildeCodeRanges(child, source, ranges));
}

function maskTildeCode(source: string, placeholders: ReadonlyMap<string, string>): string {
  const ranges: TextRange[] = [];
  collectTildeCodeRanges(STREAMING_MARKDOWN_PARSER.parse(source), source, ranges);
  let end = 0;
  let masked = '';
  for (const range of ranges) {
    const code = source.slice(range.start, range.end);
    masked += source.slice(end, range.start);
    masked += code.replace(TILDE_CODE_PUNCTUATION, (punctuation) => {
      const placeholder = placeholders.get(punctuation.charAt(0));
      return placeholder === undefined ? punctuation : placeholder.repeat(punctuation.length);
    });
    end = range.end;
  }
  return masked + source.slice(end);
}

function codePlaceholders(source: string): ReadonlyMap<string, string> | undefined {
  if (!DEFAULT_PLACEHOLDER_PATTERN.test(source)) {
    return DEFAULT_CODE_PLACEHOLDERS;
  }
  const used = new Set(source);
  const placeholders = new Map<string, string>();
  for (let code = 0xe000; code <= 0xf8ff; code += 1) {
    const char = String.fromCharCode(code);
    if (used.has(char)) {
      continue;
    }
    placeholders.set(CODE_PUNCTUATION.charAt(placeholders.size), char);
    if (placeholders.size === CODE_PUNCTUATION.length) {
      return placeholders;
    }
  }
  return undefined;
}

function tildeFenceStreamingOptions(source: string): StreamingOptions {
  const handlers = TILDE_FENCE_STAGES.flatMap(guardCompletion);
  const placeholders = codePlaceholders(source);
  if (placeholders === undefined) {
    return { remend: { handlers } };
  }
  const originalPunctuation = new Map(
    [...placeholders].map(([char, placeholder]) => [placeholder, char]),
  );
  const pattern = new RegExp(`[${[...originalPunctuation.keys()].join('')}]`, 'gu');
  return {
    remend: {
      handlers: [
        {
          name: 'maskTildeCodePunctuation',
          priority: -1,
          handle: (text) => maskTildeCode(text, placeholders),
        },
        ...handlers,
      ],
    },
    // 链接补全可能提前结束 remend，统一在分块之前还原字面字符。
    parseMarkdownIntoBlocksFn: (text) =>
      parseMarkdownIntoBlocks(
        text.replace(pattern, (char) => originalPunctuation.get(char) ?? char),
      ),
  };
}

function streamingOptions(source: string): StreamingOptions {
  if (source.includes('~~~')) {
    return tildeFenceStreamingOptions(source);
  }
  if (CJK_EMPHASIS_CLOSE.test(source)) {
    return { remend: { handlers: guardCompletion(CJK_ITALIC_STAGE) } };
  }
  return DEFAULT_STREAMING_OPTIONS;
}

/**
 * **rehype 链同样显式摊开，在中间插一条本地引用识别。**
 *
 * 次序是方案的全部（design.md D2，topos-workspace-file-links）：`raw` → `sanitize` →
 * `rehypeLocalReferences` → `harden`。识别排在 `sanitize` 之后，正文里手写的 `<local-ref>` 原始 HTML
 * 先被它删掉，伪造不出来；排在 `harden` 之前，`out/a.png` 才没被拦成「[blocked]」、`../a.png`
 * 才没被改写成 `/a.png`。
 *
 * `harden` 两档都改成 `text-only`：它仍拦 `javascript:` / `data:` / `file:` 这些（`sanitize` 已先拦过
 * 一遍，它是第二道），只是被拦下的链接与图片显示它们自己的文字，不再在正文里摆一个英文的
 * 「[blocked]」——那几个字对用户既不说明发生了什么，也不说明下一步。
 *
 * 与 `REMARK_PLUGINS` 同一条理由钉在模块级。
 */
const [HARDEN, HARDEN_OPTIONS] = defaultRehypePlugins.harden as [unknown, object];
const REHYPE_PLUGINS = [
  defaultRehypePlugins.raw,
  defaultRehypePlugins.sanitize,
  rehypeLocalReferences,
  [HARDEN, { ...HARDEN_OPTIONS, linkBlockPolicy: 'text-only', imageBlockPolicy: 'text-only' }],
] as NonNullable<Parameters<typeof Streamdown>[0]['rehypePlugins']>;

/** 与 `tokens.css` 同一个字体栈：图里的字和正文不该是两种字。 */
const DIAGRAM_FONT = 'var(--font), ui-sans-serif, system-ui, sans-serif';

/*
 * **组件表同样钉成模块常量**，而且这一条比上面那几格更要紧。
 *
 * Streamdown 每次拿到新的组件表，都会给 `code` 现包一层新组件（它要把 `inlineCode`
 * 分流出去）。组件类型一换，React 就把代码块整块卸载重挂——流式中那一段每来一个
 * delta，里面已经写完的代码块就闪一次（实测 4 个 delta 4 次）。用户原话：「模型还在
 * 回复消息的时候 codeblock……会闪烁。」
 */
const COMPONENTS = {
  p: MarkdownParagraph,
  li: MentionListItem,
  inlineCode: MarkdownInlineCode,
  /*
   * **链接必须自己接管。** Streamdown 默认把它渲染成一个带 Tailwind 类的
   * `<button>`——本仓没有 Tailwind，那串类不生效；而按钮的点击会
   * `window.open(url, '_blank')`，在桌面壳里就是弹出一个新窗口。
   * 语义也一并丢了（右键没有「复制链接地址」）。理由全文在 `MarkdownLink` 上。
   */
  a: MarkdownLink,
  /* 图片也必须自己接管：那层壳固定带一颗下载按钮，理由全文在 `MarkdownImage` 上。 */
  img: MarkdownImage,
  /* 本地引用：能打开的是文件链接，打不开的是带原路径的文字。理由在 `MarkdownLocalReference` 上。 */
  [LOCAL_REFERENCE_TAG]: MarkdownLocalReference,
};
const PLAIN_EMAIL_COMPONENTS = { ...COMPONENTS, a: PlainEmailLink };

interface MarkdownBodyProps {
  text: string;
  live: boolean;
  animating?: boolean;
  plainEmailLinks?: boolean;
}

/**
 * **流式中的长正文分段交给 Streamdown**，定稿之后仍是一整份。
 *
 * 每来一个增量，整段都要重新切块、重新协调：40k 字符时一个增量 66ms，思考流陷入循环
 * 时页面就此卡死。分段之后前面各段文本不变，被 Streamdown 的 memo 整段跳过，每个增量
 * 只重新解析尾段（`markdown-live-segments.ts`，用例 `markdown-live-cost.test.tsx`）。
 *
 * 段与段之间的边距由两个修饰类接上（`markdown.css`）：各段根节点的首尾子元素原本被
 * 清零边距，分段处不清，排出来与整段一样。
 *
 * **流式与定稿是同一棵树**：不论几段，一律是一组按序号带键的 `MarkdownFlow`，没有外包
 * 的那层 `<div>`。从前分段时包一层 `<div>`、定稿时直接返回 `MarkdownFlow`，根节点类型
 * 一换，React 就把整段卸载重挂——代码块先退回纯文本再上色，选区丢失、高度跳动。现在
 * 定稿时第一段原地并入后文，已经挂着的节点不动（`markdown-live-settle.test.tsx`）。
 */
export function MarkdownBody(props: MarkdownBodyProps): ReactNode {
  const segments = props.live ? liveSegmentsOf(props.text) : [props.text];
  const last = segments.length - 1;
  return segments.map((segment, index) => (
    <MarkdownFlow
      // 边界稳定（`liveSegmentsOf`），第几段就是这一段的身份。
      key={index}
      {...props}
      text={segment}
      animating={index === last && props.animating === true}
      className={segmentClassOf(index, last)}
    />
  ));
}

function segmentClassOf(index: number, last: number): string {
  return [
    'markdown-flow',
    ...(index > 0 ? ['markdown-flow-after'] : []),
    ...(index < last ? ['markdown-flow-before'] : []),
  ].join(' ');
}

function MarkdownFlow(props: MarkdownBodyProps & { className: string }): ReactNode {
  const dark = useColorScheme() === 'dark';
  const staticPlugins = dark ? STATIC_PLUGINS_DARK : STATIC_PLUGINS_LIGHT;
  /*
   * **流式里长出来的那一份，定稿后仍按分块模式渲染。** Streamdown 的 `static` 与
   * `streaming` 是两棵不同的树（整份一棵 vs 按块各一棵），切模式就整段重挂。定稿只关掉
   * 未闭合语法的补全；重新挂载（重开会话、滚出视口再滚回）时才走整份的 `static`。
   */
  const grewLive = useRef(props.live);
  grewLive.current ||= props.live;
  return (
    <Streamdown
      className={props.className}
      mode={grewLive.current ? 'streaming' : 'static'}
      parseIncompleteMarkdown={props.live}
      {...(props.live ? streamingOptions(props.text) : DEFAULT_STREAMING_OPTIONS)}
      isAnimating={props.animating === true}
      /*
       * **只开代码块的复制，别的控件一律不开。**
       *
       * 转录那一层的「复制」拷的是整轮回复，而用户要的常常是其中一段代码——代码块自带
       * 横向滚动，长行手动拖选拖不全。
       *
       * 下载 / 全屏 / 表格那几档仍然关着：它们按 Tailwind 排版（本仓没有 Tailwind），
       * 开出来是一排没有边框没有间距的裸按钮——那正是这里当初把 `controls` 整个关掉的
       * 原因。复制这一颗的样式由 `markdown.css` 自己补。
       *
       * **不走"接管 `pre` / `code` 自己画一个"那条路**：实测两条都不成立——接管 `code`
       * 会拆掉 `pre > code` 那层标准嵌套，接管 `pre` 会**顶掉 Shiki 的高亮壳**
       * （`transcript-code.test.ts` 那条「代码块交给 Streamdown 的高亮壳」当场变红），
       * 而代码高亮比一颗按钮重要得多。
       */
      controls={{ code: { copy: true, download: false }, table: false, mermaid: false }}
      /*
       * 按钮的 `title` 是它读屏与悬停时唯一的说明，缺省是英文的 "Copy Code"。
       * 只覆盖用得上的那一条：整张表抄下来的话，下次它加一个键我们这份就悄悄过期了。
       */
      translations={{ copyCode: '复制代码' } as never}
      lineNumbers={false}
      /* 两条变换各自的理由写在 `markdown-remark.ts` 上，都是冲着"外部程序写的正文"去的。 */
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      components={props.plainEmailLinks ? PLAIN_EMAIL_COMPONENTS : COMPONENTS}
      /*
       * **流式期间不挂高亮，定稿之后才挂。**
       *
       * `@streamdown/code` 的缓存键里带着 `code.length` 与末尾 100 字符
       * （它 `dist` 里那个 `x()`）——流式时每多一个字符键就变、缓存永不命中，
       * `highlight()` 当帧返回 `null`（这一帧没有高亮），异步算完再回调塞进去。
       * 于是**每个字符都走一遍「无色 → 有色」**，屏幕上就是代码块一直在闪。
       *
       * 实测：74 字符的代码逐字符喂进去，74 帧里当帧拿到结果的次数是 **0**；
       * 内容不变时重复 5 次全部命中。所以不是"高亮慢"，是"流式的每一帧对它
       * 都是全新内容"——这条在插件那一侧改不了，只能不在那个阶段用它。
       *
       * 代价是流式时代码没有颜色。换来的是它**稳定**：定稿那一刻一次上色，
       * 只跳一次，且跳在用户本来就在等的那个节点上——上色是在已挂着的节点上原地
       * 换内容，不重挂（`markdown-live-settle.test.tsx`）。
       *
       * **Mermaid 一起关，而且它更该关**：那个插件（`@streamdown/mermaid`）连缓存
       * 都没有，每一帧都真跑一次 `mermaid.render()`——而流式中途的图定义大多是
       * 半截的，`suppressErrorRendering` 把失败吞掉，屏幕上就是一张图反复出现又
       * 消失。一次完整渲染的代价也远大于一次高亮。定稿之前先让用户看着源码长出来。
       */
      plugins={props.live ? LIVE_PLUGINS : staticPlugins}
      shikiTheme={SHIKI_THEMES}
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

type ParagraphProps = React.ComponentProps<typeof MentionParagraph>;

/**
 * **段落自己说清"我这一段就是一张图"。**
 *
 * 判据（以及为什么判在这一层）写在 `isFigureParagraph` 上；这里只负责把结论挂成
 * `data-md-figure`，剩下的交给 `markdown.css`。`MentionParagraph` 把收到的属性原样
 * 展开到 `<p>` 上（`domProps`），所以挂得上去。
 *
 * 那一处断言是为了绕开类型这一格：`HTMLAttributes` 不声明 `data-*`（JSX 只对内建元素
 * 放行这类属性，对组件不放行），而运行时它一路直达 DOM。
 */
function MarkdownParagraph(props: ParagraphProps): ReactNode {
  if (!isFigureParagraph(props.node)) {
    return <MentionParagraph {...props} />;
  }
  const marked = { ...props, 'data-md-figure': '' } as ParagraphProps;
  return <MentionParagraph {...marked} />;
}

/** 行内代码：`remark-math` 产出的行内公式（`code.language-math`）交给公式渲染，其余照旧。 */
function MarkdownInlineCode(props: React.ComponentProps<typeof MentionInlineCode>): ReactNode {
  return isInlineMath(props.className) ? (
    <InlineMath>{props.children}</InlineMath>
  ) : (
    <MentionInlineCode {...props} />
  );
}

function PlainEmailLink(props: React.ComponentProps<typeof MarkdownLink>) {
  return props.href?.startsWith('mailto:') ? (
    <span>{props.children}</span>
  ) : (
    <MarkdownLink {...props} />
  );
}
