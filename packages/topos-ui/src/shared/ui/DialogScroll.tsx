import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../controls.js';
import styles from './task-dialogs.module.css';

/** 滚动提示取决于实际溢出；分节入口与正文共用标题来源。 */
export function DialogScroll(props: {
  readonly children: ReactNode;
  readonly sectionNavigation?: boolean | undefined;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const update = () => {
    const node = scroll.current;
    if (!node) {
      return;
    }
    const start = node.scrollTop > 1;
    const end = node.scrollTop + node.clientHeight < node.scrollHeight - 1;
    setEdges((old) => (old.start === start && old.end === end ? old : { start, end }));
  };
  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) {
      return;
    }
    setHeadings(props.sectionNavigation ? [...node.querySelectorAll<HTMLElement>('h2, h3')] : []);
    update();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(update);
    observer.observe(node);
    for (const child of node.children) {
      observer.observe(child);
    }
    update();
    return () => observer.disconnect();
  }, [props.children, props.sectionNavigation]);
  return (
    <>
      {headings.length === 0 ? null : (
        <nav className={styles.sectionNavigation} aria-label="表单分节">
          {headings.map((heading, index) => (
            <Button
              key={index}
              type="text"
              size="small"
              onClick={() => {
                heading.scrollIntoView({ block: 'start', behavior: 'instant' });
                heading.tabIndex = -1;
                heading.focus({ preventScroll: true });
              }}
            >
              {heading.textContent}
            </Button>
          ))}
        </nav>
      )}
      <div
        className={styles.scroll}
        ref={scroll}
        onScroll={update}
        data-scroll-start={edges.start}
        data-scroll-end={edges.end}
      >
        {props.children}
      </div>
    </>
  );
}
