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
  const [active, setActive] = useState(0);
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const update = () => {
    const node = scroll.current;
    if (!node) {
      return;
    }
    const titles = props.sectionNavigation ? [...node.querySelectorAll<HTMLElement>('h2, h3')] : [];
    const top = node.getBoundingClientRect().top;
    const reached = titles
      .map((heading, index) => ({ index, top: heading.getBoundingClientRect().top }))
      .filter((heading) => heading.top <= top + 24)
      .sort((a, b) => b.top - a.top);
    setActive(reached[0]?.index ?? 0);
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
              aria-current={index === active ? 'location' : undefined}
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
        className={styles.scrollFrame}
        data-scroll-start={edges.start}
        data-scroll-end={edges.end}
      >
        <div className={styles.scroll} ref={scroll} onScroll={update}>
          {props.children}
        </div>
      </div>
    </>
  );
}
