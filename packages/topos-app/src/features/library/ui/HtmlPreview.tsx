import { Radio } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './html-preview.module.css';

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
      setDocumentWidth(Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
    }
  }, []);
  useEffect(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(() => {
      setSize({ width: element.clientWidth, height: element.clientHeight });
      setDocumentWidth(0);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const request = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(request);
  }, [size.width, content, measure]);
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
      <div ref={viewport} className={styles.viewport}>
        <div className={styles.canvas} style={{ width: width * scale, height: size.height }}>
          <iframe
            ref={frame}
            title="HTML 预览"
            sandbox="allow-same-origin"
            srcDoc={content}
            onLoad={measure}
            style={{ width, height: size.height / scale, transform: `scale(${scale})` }}
          />
        </div>
      </div>
    </div>
  );
}
