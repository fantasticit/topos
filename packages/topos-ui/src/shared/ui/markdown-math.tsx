import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * **数学公式**（U04）：`$…$` 行内、`$$…$$` 块级。
 *
 * 语法由 `remark-math` 识别（见 `MarkdownBody` 的 remark 链），渲染交给 KaTeX。KaTeX 连同
 * 字体与样式表有数百 KB，而绝大多数回复一个公式都没有——所以它与 Mermaid 同一条路：
 * **第一次真有公式要画时才加载**。加载完成之前先显示原文，不转圈。
 *
 * 只走 React 组件，不走 rehype 插件：rehype 那一侧是同步的，等不了一次动态加载。行内公式经
 * `inlineCode`（`code.language-math`）进来，块级公式经代码块的自定义渲染器（语言 `math`）进来
 * ——后者只挂在定稿的插件表上，流式中块级公式与代码块一样先显示源码，整轮收场时才渲染。
 *
 * 解析失败（KaTeX 抛错）退回原文并说明，不吞掉也不留一块空白。
 */
interface KatexModule {
  readonly render: (
    source: string,
    element: HTMLElement,
    options: { displayMode: boolean; throwOnError: boolean; output: 'htmlAndMathml' },
  ) => void;
}

let loading: Promise<KatexModule> | undefined;

/** KaTeX 本体、样式表与「复制选区得源码」扩展一起按需加载，只加载一次。 */
function loadKatex(): Promise<KatexModule> {
  loading ??= Promise.all([
    import('katex'),
    import('katex/dist/katex.min.css'),
    import('katex/contrib/copy-tex'),
  ]).then(([module]) => module.default as unknown as KatexModule);
  return loading;
}

const MATH_ERROR_NOTE = '公式无法渲染，已显示原文。';

type MathState = 'pending' | 'ready' | 'failed';

function useKatex(source: string, displayMode: boolean) {
  const target = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<MathState>('pending');
  useLayoutEffect(() => {
    let live = true;
    setState('pending');
    loadKatex().then(
      (katex) => {
        const node = target.current;
        if (!live || node === null) {
          return;
        }
        try {
          katex.render(source, node, { displayMode, throwOnError: true, output: 'htmlAndMathml' });
          setState('ready');
        } catch {
          node.textContent = '';
          setState('failed');
        }
      },
      () => {
        if (live) {
          setState('failed');
        }
      },
    );
    return () => {
      live = false;
    };
  }, [source, displayMode]);
  return { target, state };
}

function textOf(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }
  return Array.isArray(children) ? children.map(textOf).join('') : '';
}

/** 行内公式。渲染出来之前与失败时都显示带定界符的原文。 */
export function InlineMath(props: { readonly children?: ReactNode }): ReactNode {
  const source = textOf(props.children);
  const { target, state } = useKatex(source, false);
  return (
    <span data-math="inline" data-math-error={state === 'failed' ? '' : undefined}>
      <span ref={target} hidden={state !== 'ready'} />
      {state === 'ready' ? null : <code>{`$${source}$`}</code>}
      {state === 'failed' ? <span data-math-note="">{MATH_ERROR_NOTE}</span> : null}
    </span>
  );
}

function rawBlock(source: string): ReactNode {
  return (
    <pre>
      <code>{['$$', source, '$$'].join('\n')}</code>
    </pre>
  );
}

function RenderedBlockMath(props: { readonly source: string }): ReactNode {
  const { target, state } = useKatex(props.source, true);
  return (
    <div data-math="block" data-math-error={state === 'failed' ? '' : undefined}>
      <span ref={target} hidden={state !== 'ready'} />
      {state === 'ready' ? null : rawBlock(props.source)}
      {state === 'failed' ? <p data-math-note="">{MATH_ERROR_NOTE}</p> : null}
    </div>
  );
}

/** 块级公式：代码块自定义渲染器的签名（`CustomRendererProps`）。未闭合时只显示原文。 */
export function BlockMath(props: { readonly code: string; readonly isIncomplete: boolean }) {
  const source = props.code.trim();
  return props.isIncomplete ? rawBlock(source) : <RenderedBlockMath source={source} />;
}

/** `inlineCode` 里认出行内公式（`remark-math` 产出 `code.language-math`）。 */
export function isInlineMath(className: string | undefined): boolean {
  return className?.split(/\s+/).includes('language-math') === true;
}
