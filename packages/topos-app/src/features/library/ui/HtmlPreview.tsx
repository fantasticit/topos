import { Radio } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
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
    '<style data-topos-preview="true">html,body{width:max-content;min-width:100%;min-height:100%;overflow:visible;}canvas{display:block;max-width:100%;}</style>';
  return dimensions.includes('</head>')
    ? dimensions.replace('</head>', `${style}</head>`)
    : `${style}${dimensions}`;
}

function layoutLeftOf(element: HTMLElement): number {
  let left = 0;
  let current: HTMLElement | null = element;
  while (current !== null) {
    left += current.offsetLeft;
    current = current.offsetParent as HTMLElement | null;
  }
  return left;
}

/** 根节点在收缩 iframe 中可能不报告后代的固定画布；逐层取固有布局宽度避免误判为已适宽。 */
export function intrinsicDocumentWidth(document: Document): number {
  let width = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0);
  for (const element of document.body?.querySelectorAll<HTMLElement>('*') ?? []) {
    width = Math.max(width, layoutLeftOf(element) + element.offsetWidth, element.scrollWidth);
  }
  return Math.ceil(width);
}

/** 脚本始终禁用；同源权限只用于宿主测量静态文档的布局宽度。 */
export function HtmlPreview({ content }: { content: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [fit, setFit] = useState(true);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [documentWidth, setDocumentWidth] = useState(0);
  const measure = useCallback(() => {
    const document = frame.current?.contentDocument;
    if (document?.body) {
      setDocumentWidth(intrinsicDocumentWidth(document));
    }
  }, []);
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
    const request = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(request);
  }, [size.width, size.height, content, measure]);
  useEffect(() => {
    setDocumentWidth(0);
    setFit(true);
  }, [content]);
  const width = Math.max(size.width, documentWidth);
  const scale = fit ? Math.min(1, size.width / width) : 1;
  return (
    <div className={styles.preview} data-html-preview>
      <Radio.Group
        optionType="button"
        size="small"
        value={fit ? 'fit' : 'original'}
        onChange={(event) => setFit(event.target.value === 'fit')}
        options={[
          { label: '适应宽度', value: 'fit' },
          { label: '原始尺寸', value: 'original' },
        ]}
      />
      <div
        ref={viewport}
        className={styles.viewport}
        data-fit={fit}
        style={{ overflowX: fit ? 'hidden' : 'auto' }}
      >
        <div className={styles.canvas} style={{ width: width * scale, height: size.height }}>
          <iframe
            ref={frame}
            title="HTML 预览"
            sandbox="allow-same-origin"
            srcDoc={previewContent(content)}
            onLoad={measure}
            style={{ width, height: size.height / scale, transform: `scale(${scale})` }}
          />
        </div>
      </div>
    </div>
  );
}
