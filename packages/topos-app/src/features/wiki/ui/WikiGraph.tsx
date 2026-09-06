import { useMemo, useState } from 'react';
import { Button, Switch } from 'antd';
import type { WikiSnapshot } from '@topos/plugin-wiki/browser';
import styles from './wiki-pane.module.css';

export function WikiGraph(props: {
  snapshot: WikiSnapshot;
  selected: string;
  onSelect: (path: string) => void;
}) {
  const [local, setLocal] = useState(true);
  const pages = useMemo(() => {
    const connected = new Set([props.selected]);
    for (const link of props.snapshot.links) {
      if (link.to === props.selected) {
        connected.add(link.from);
      }
      if (link.from === props.selected && link.to !== null) {
        connected.add(link.to);
      }
    }
    return props.snapshot.pages.filter(
      (page) =>
        (page.kind === 'page' || page.path === props.selected) &&
        (!local || connected.has(page.path)),
    );
  }, [props.snapshot, props.selected, local]);
  const visible = pages.slice(0, 80);
  const positions = new Map(
    visible.map((page, index) => {
      const angle = index * Math.PI * (3 - Math.sqrt(5));
      const radius = Math.sqrt(index / Math.max(1, visible.length - 1)) * 210;
      return [page.path, { x: 340 + Math.cos(angle) * radius, y: 255 + Math.sin(angle) * radius }];
    }),
  );
  return (
    <section className={styles.graph} aria-label="知识关系图">
      <div className={styles.graphTools}>
        <Switch checked={local} onChange={setLocal} aria-label="仅显示当前页面关联" />
        <span>仅当前页面关联</span>
        <span>{pages.length} 个页面</span>
      </div>
      {pages.length > 80 ? (
        <p role="status">当前显示前 80 个页面，请选择页面查看局部关系。</p>
      ) : null}
      {pages.length === 0 ? (
        <p>没有符合条件的知识页面。可关闭局部筛选，或交给 AI 补充页面链接。</p>
      ) : null}
      <svg viewBox="0 0 680 510" role="img" aria-label="页面之间的链接关系">
        {props.snapshot.links.map((link, index) => {
          const from = positions.get(link.from);
          const to = link.to === null ? undefined : positions.get(link.to);
          return from === undefined || to === undefined ? null : (
            <line key={index} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={styles.edge} />
          );
        })}
        {visible.map((page) => {
          const point = positions.get(page.path)!;
          return (
            <g
              key={page.path}
              role="button"
              tabIndex={0}
              aria-label={page.title}
              onClick={() => props.onSelect(page.path)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  props.onSelect(page.path);
                }
              }}
              transform={`translate(${point.x}, ${point.y})`}
            >
              <rect x={-90} y={-34} width={180} height={50} className={styles.hitTarget} />
              <circle r={page.path === props.selected ? 8 : 5} className={styles.node} />
              <text y={-13} textAnchor="middle">
                {page.title.slice(0, 18)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className={styles.graphLinks} aria-label="打开图中页面">
        {visible.map((page) => (
          <Button key={page.path} type="text" onClick={() => props.onSelect(page.path)}>
            {page.title}
          </Button>
        ))}
      </div>
    </section>
  );
}
