import { Radio } from 'antd';
import { useEffect, useRef, useState } from 'react';
import styles from './html-preview.module.css';

function previewContent(content: string): string {
  const dimensions = content.replace(
    /<canvas\b([^>]*?)\bwidth=["'](\d+)["']([^>]*?)\bheight=["'](\d+)["']([^>]*)>/giu,
    (
      match: string,
      before: string,
      width: string,
      middle: string,
      height: string,
      after: string,
    ) => {
      const dimensions = `width:${width}px;height:${height}px;`;
      if (/\bstyle=/iu.test(match)) {
        return match.replace(
          /\bstyle=["']([^"']*)["']/iu,
          (_style, value: string) => `style="${value};${dimensions}"`,
        );
      }
      return `<canvas${before}${middle}${after} style="${dimensions}">`;
    },
  );
  const style =
    '<style data-topos-preview="true">' +
    'html,body{overflow:visible;}' +
    'canvas{display:block;max-width:100%;}' +
    'html,body,*{scrollbar-width:none!important;scrollbar-gutter:auto!important;}' +
    ':is(#topos-preview-scrollbar-guard,*)::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}' +
    '</style>';
  const runtime = `<script data-topos-preview="true">
(() => {
  const measured = (node) => typeof node?.offsetLeft === 'number';
  const positionOf = (element) => {
    let left = 0;
    let top = 0;
    let current = element;
    while (measured(current)) {
      left += current.offsetLeft;
      top += current.offsetTop;
      current = current.offsetParent;
    }
    return { left, top };
  };
  const sizeOf = () => {
    let width = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0);
    let height = Math.max(document.documentElement.clientHeight, document.body?.scrollHeight ?? 0);
    for (const element of document.body?.querySelectorAll('*') ?? []) {
      if (measured(element)) {
        const position = positionOf(element);
        width = Math.max(width, position.left + element.offsetWidth, element.scrollWidth);
        height = Math.max(height, position.top + element.offsetHeight, element.scrollHeight);
      }
    }
    return { width: Math.ceil(width), height: Math.ceil(height) };
  };
  let pending = 0;
  const report = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => {
      for (const element of document.querySelectorAll('*')) {
        element.style.setProperty('scrollbar-width', 'none', 'important');
        element.style.setProperty('scrollbar-gutter', 'auto', 'important');
      }
      parent.postMessage({ type: 'topos.html-preview.layout.v1', ...sizeOf() }, '*');
    });
  };
  const ready = () => {
    report();
    const observer = new ResizeObserver(report);
    observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
    if (document.body) {
      new MutationObserver(report).observe(document.body, { childList: true, subtree: true });
    }
  };
  document.readyState === 'loading'
    ? document.addEventListener('DOMContentLoaded', ready, { once: true })
    : ready();
  addEventListener('load', report, true);
  addEventListener('resize', report);
})();
</script>`;
  const additions = `${style}${runtime}`;
  return dimensions.includes('</head>')
    ? dimensions.replace('</head>', `${additions}</head>`)
    : `${additions}${dimensions}`;
}

/**
 * 这个东西有没有 `offset*` 那一套盒模型读数。
 *
 * **不能用 `instanceof HTMLElement` 判**：元素来自 iframe 那个 realm，父页面的构造函数
 * 对它一律为假。鸭子判断同时挡掉了 `<svg>`、`<math>` 及其后代——它们不是 `HTMLElement`，
 * `offsetLeft` 与 `offsetParent` 都是 `undefined`，上溯若照着 `!== null` 往上走，就会
 * 撞进空引用抛 `TypeError`，整次测量连同适应宽度一起失效。
 *
 * **这条判据得用在每一跳上，不只是起点。** `<foreignObject>` 里的 HTML 元素自己有
 * `offsetLeft`，可它的 `offsetParent` 是那个 `foreignObject`。把上溯改成宽松判空
 * （「既不是 `null` 也不是 `undefined`」）是个看着很自然的修法，但它会往上多走一跳拿到
 * `undefined`，`left += undefined` 得到 `NaN`——`NaN` 比抛错更难查：不抛异常，一路淌进
 * `documentWidth` 与 `scale`，最后是一条被浏览器丢弃的 `transform: scale(NaN)`，屏幕上
 * 同样不缩放。所以判的是「有没有读数」，不是「是不是空」。mermaid 默认用它画标签。
 */
function measured(node: unknown): node is HTMLElement {
  return typeof (node as HTMLElement | undefined)?.offsetLeft === 'number';
}

function layoutLeftOf(element: HTMLElement): number {
  let left = 0;
  let current: unknown = element;
  while (measured(current)) {
    left += current.offsetLeft;
    current = current.offsetParent;
  }
  return left;
}

/** 根节点在收缩 iframe 中可能不报告后代的固定画布；逐层取固有布局宽度避免误判为已适宽。 */
export function intrinsicDocumentWidth(document: Document): number {
  let width = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0);
  for (const element of document.body?.querySelectorAll('*') ?? []) {
    if (!measured(element)) {
      continue;
    }
    width = Math.max(width, layoutLeftOf(element) + element.offsetWidth, element.scrollWidth);
  }
  return Math.ceil(width);
}

const MAX_DOCUMENT_WIDTH = 32_768;
const MAX_DOCUMENT_HEIGHT = 1_048_576;

function previewHeightOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.min(MAX_DOCUMENT_HEIGHT, Math.ceil(value));
}

export function htmlPreviewSizeOf(
  event: Pick<MessageEvent, 'data' | 'source'>,
  source: Window | null,
): { width: number; height: number } | undefined {
  if (event.source !== source || typeof event.data !== 'object' || event.data === null) {
    return undefined;
  }
  const message = event.data as { type?: unknown; width?: unknown; height?: unknown };
  if (
    message.type !== 'topos.html-preview.layout.v1' ||
    typeof message.width !== 'number' ||
    !Number.isFinite(message.width) ||
    message.width <= 0
  ) {
    return undefined;
  }
  return {
    width: Math.min(MAX_DOCUMENT_WIDTH, Math.ceil(message.width)),
    height: previewHeightOf(message.height),
  };
}

/** 文档脚本在不透明来源沙箱内运行；父页面只接收有限的布局尺寸。 */
export function HtmlPreview({ content, src }: { content: string; src?: string | undefined }) {
  const viewport = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [fit, setFit] = useState(true);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [documentSize, setDocumentSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(() => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      setSize((current) =>
        current.width === next.width && current.height === next.height ? current : next,
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const receive = (event: MessageEvent): void => {
      const next = htmlPreviewSizeOf(event, frame.current?.contentWindow ?? null);
      if (next !== undefined) {
        // 只扩大内容基准；视口本身变高的读数不能被记成新的固有高度。
        const contentHeight = next.height > (frame.current?.clientHeight ?? 0) ? next.height : 0;
        setDocumentSize((current) => {
          const width = Math.max(current.width, next.width);
          const height = Math.max(current.height, contentHeight);
          return current.width === width && current.height === height ? current : { width, height };
        });
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => {
    setDocumentSize({ width: 0, height: 0 });
    setFit(true);
  }, [content, src]);
  const width = Math.max(size.width, documentSize.width);
  const scale = fit ? Math.min(1, size.width / width) : 1;
  const height = Math.max(size.height / scale, documentSize.height);
  return (
    <div className={styles.preview} data-html-preview>
      <div className={styles.toolbar}>
        <Radio.Group
          aria-label="预览尺寸"
          optionType="button"
          size="small"
          value={fit ? 'fit' : 'original'}
          onChange={(event) => setFit(event.target.value === 'fit')}
          options={[
            { label: '适应宽度', value: 'fit' },
            { label: '原始尺寸', value: 'original' },
          ]}
        />
      </div>
      <div
        ref={viewport}
        className={styles.viewport}
        data-fit={fit}
        style={{ overflowX: fit ? 'hidden' : 'auto' }}
      >
        <div className={styles.canvas} style={{ width: width * scale, height: height * scale }}>
          <iframe
            ref={frame}
            title="HTML 预览"
            sandbox="allow-scripts"
            allow="fullscreen"
            {...(src === undefined ? { srcDoc: previewContent(content) } : { src })}
            style={{ width, height, transform: `scale(${scale})` }}
          />
        </div>
      </div>
    </div>
  );
}
