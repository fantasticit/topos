import { Children, cloneElement, isValidElement, type HTMLAttributes, type ReactNode } from 'react';

import { parseMentions, segmentsOf } from '../lib/mention.js';
import { useExternalLinkOpener } from './ExternalLinkProvider.js';
import { MentionChip } from './MentionChip.js';

/**
 * 一段正文里的 `@skill{id}` / `@expert{id}` / `@file{id}` 画成芯片。
 *
 * 用户气泡走 Tiptap 节点；这里给**不是编辑器的地方**用——任务标题、markdown 段落。
 */
export function MentionText(props: {
  text: string;
  /**
   * 点开文件 mention。**只对 `file` 一档生效**——技能与专家没有可打开的东西，
   * 给它们挂上点击等于造出一个按下去什么都不发生的按钮。
   * 这条规则与编辑器里那份节点视图（`MentionNodeView`）一字不差。
   */
  onOpenFile?: (id: string) => void;
}): ReactNode {
  const parts = segmentsOf(props.text);
  if (parts.every((part) => part.type === 'text')) {
    return props.text;
  }
  return parts.map((part, index) => {
    if (part.type === 'text') {
      return part.text;
    }
    const onOpen = part.mention.kind === 'file' ? props.onOpenFile : undefined;
    return (
      <MentionChip
        key={`${part.mention.kind}:${part.mention.id}:${index}`}
        mention={part.mention}
        {...(onOpen === undefined ? {} : { onOpen })}
      />
    );
  });
}

/**
 * 只往短语节点里钻（em / strong / a …）。代码块、图表是函数组件，钻进去会把围栏
 * 源码拆成芯片。
 */
const PHRASING = new Set(['em', 'strong', 'a', 'del', 'span', 'i', 'b', 'u']);

function mentionChildren(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === 'string') {
      return <MentionText text={child} />;
    }
    if (!isValidElement(child)) {
      return child;
    }
    if (typeof child.type !== 'string' || !PHRASING.has(child.type)) {
      return child;
    }
    const nested = (child.props as { children?: ReactNode }).children;
    if (nested === undefined) {
      return child;
    }
    return cloneElement(child, undefined, mentionChildren(nested));
  });
}

/**
 * 行内 code 的全文恰好是一枚 mention 时，换成芯片。带换行的是围栏，不动。
 */
function mentionInlineCode(children: ReactNode): ReactNode | undefined {
  const text = flattenText(children);
  if (text.includes('\n')) {
    return undefined;
  }
  const spans = parseMentions(text.trim());
  const span = spans[0];
  if (spans.length !== 1 || span === undefined) {
    return undefined;
  }
  if (span.start !== 0 || span.end !== text.trim().length) {
    return undefined;
  }
  return <MentionChip mention={span.mention} />;
}

/**
 * 这三个组件交给 Streamdown 的 `components`，而它按 `Record<string, unknown> & ExtraProps`
 * 来调——**签名里必须留着 `node`**，否则 TS 的弱类型检测会拒绝整张表：
 * `HTMLAttributes` 全是可选属性，与那个形状「没有一个共同属性」。
 *
 * `node` 本身在 `domProps` 里被剥掉（它不是合法 DOM 属性），留在签名上只为让两边对得上。
 */
type MarkdownNodeProps<E extends HTMLElement> = HTMLAttributes<E> & { node?: unknown };

export function MentionParagraph(props: MarkdownNodeProps<HTMLParagraphElement>): ReactNode {
  return <p {...domProps(props)}>{mentionChildren(props.children)}</p>;
}

export function MentionListItem(props: MarkdownNodeProps<HTMLLIElement>): ReactNode {
  return <li {...domProps(props)}>{mentionChildren(props.children)}</li>;
}

export function MentionInlineCode(props: MarkdownNodeProps<HTMLElement>): ReactNode {
  const chip = mentionInlineCode(props.children);
  return chip === undefined ? <code {...domProps(props)} /> : chip;
}

/**
 * markdown 里的链接。**接管 Streamdown 那一份**。
 *
 * 它默认渲染的是一个 `<button data-streamdown="link">`，带一串 Tailwind 类
 * （`text-primary` / `underline` / `font-medium`）。两个后果：
 *
 *  1. **本仓没有 Tailwind**，那串类一条都不生效——链接长得和正文一样，看不出可点。
 *     `streamdown/styles.css` 救不了：那个文件只有 499 字节，全是动画关键帧。
 *  2. 按钮的点击走 Streamdown 自己的处理，最终 `window.open(url, '_blank')`
 *     ——在桌面壳的 webview 里那是**新开一个窗口**。
 *
 * 还有一条不显眼但更要紧的：**`<button>` 不是链接**。右键没有「复制链接地址」、
 * 中键开不了新标签、读屏读出来是"按钮"。那不是样式问题，是语义丢了。
 *
 * 所以这里换回一个真的 `<a>`。**`noopener` 不是可选项**：不给的话新页面能通过
 * `window.opener` 反向操作本窗口。
 *
 * 没有 `href` 的（形如 `[文字]()` 的残缺链接、流式输出到一半的）**不吐 `<a>`**：
 * 一个 href 为空的链接点下去会把当前页导航掉，而这里是一个桌面应用的主视图。
 */
export function MarkdownLink(
  props: MarkdownNodeProps<HTMLAnchorElement> & { href?: string | undefined },
): ReactNode {
  const open = useExternalLinkOpener();
  const rest = domProps(props);
  const href = props.href ?? '';
  if (href.trim() === '') {
    return <span {...rest} />;
  }
  /*
   * **桌面壳里点击要自己接管。** `target="_blank"` 在 webview 里什么都不会发生
   * （新窗口请求被拦下，而壳没有把它转给系统浏览器的路），用户点了一下毫无反应、
   * 也没有一处报错。`openExternalLink` 接管成功就阻止默认行为；拿不到壳（浏览器里
   * 开的页、将来的 web 版）时它回 `false`，原生行为照旧。
   *
   * `href` / `target` / `rel` 一个都不去掉：右键的「复制链接地址」、中键新开、
   * 读屏对链接的识别都靠它们，而那些在桌面壳里同样是用户会用的动作。
   */
  return (
    <a
      {...rest}
      data-md-link=""
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        // 修饰键交回给平台：用户按住 ⌘/Ctrl 点的时候要的是他自己那套行为。
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey) {
          return;
        }
        /*
         * **先同步判断是不是桌面壳，再决定阻不阻止默认行为。**
         * `preventDefault` 过不了 `await`——等异步结果回来那一帧，浏览器早按原生
         * 行为处理完了；而无条件阻止会让浏览器里的链接彻底打不开。
         */
        if (open === undefined) {
          return;
        }
        event.preventDefault();
        open(href);
      }}
    />
  );
}

function flattenText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(flattenText).join('');
  }
  if (isValidElement(node)) {
    return flattenText((node.props as { children?: ReactNode }).children);
  }
  return '';
}

/**
 * 剥掉 `node` 再交给真实 DOM 元素。
 *
 * Streamdown 会把它解析出来的那棵语法树节点一并塞进 props，而 `node` 不是合法的
 * DOM 属性——原样展开进 `<p>` 会让 React 在控制台里逐条抱怨未知属性。
 *
 * 用 `delete` 而不是解构丢弃：`const { node: _node, ...rest }` 会留下一个从不被读的
 * 绑定，而本仓的 `no-unused-vars` 不放过它（下划线前缀只对函数参数生效）。
 */
function domProps<T extends HTMLAttributes<HTMLElement>>(
  props: T & { node?: unknown },
): Omit<T, 'node'> {
  const rest = { ...props };
  delete rest.node;
  return rest;
}
