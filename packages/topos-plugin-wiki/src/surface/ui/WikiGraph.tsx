import { useEffect, useMemo, useRef, useState, type PointerEvent as PointerEvent_ } from 'react';
import { Tooltip } from 'antd';
import { Button, Switch } from '@topos/ui/controls.js';
import { ArrowsOut, Minus, Plus } from '@phosphor-icons/react';
import type { WikiSnapshot } from '@topos/plugin-wiki/browser';
import { layoutGraph, type Point } from '../model/graph-layout.js';
import styles from './wiki-pane.module.css';

/** 画布的坐标系。视图缩放靠一层 `transform`，`viewBox` 自己不动。 */
const WIDTH = 760;
const HEIGHT = 520;
const LIMIT = 80;
const IDENTITY = { x: 0, y: 0, k: 1 } as const;

interface View {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/**
 * 客户端像素与画布单位的换算。
 *
 * `viewBox` 按 `xMidYMid meet` 摆放，于是画布不一定铺满元素——两侧或上下会留白。
 * 不把留白算进去的话，光标缩放与节点拖拽会整体偏一段，越窄的窗口偏得越多。
 */
function metricsOf(svg: SVGSVGElement | null) {
  const rect = svg?.getBoundingClientRect();
  if (rect === undefined || rect.width <= 0 || rect.height <= 0) {
    return undefined;
  }
  const scale = Math.min(rect.width / WIDTH, rect.height / HEIGHT);
  return {
    scale,
    left: rect.left + (rect.width - WIDTH * scale) / 2,
    top: rect.top + (rect.height - HEIGHT * scale) / 2,
  };
}

function anchorOf(svg: SVGSVGElement | null, clientX: number, clientY: number): Point | undefined {
  const metrics = metricsOf(svg);
  return metrics === undefined
    ? undefined
    : { x: (clientX - metrics.left) / metrics.scale, y: (clientY - metrics.top) / metrics.scale };
}

/** 以某一点为锚放缩：那一点在屏幕上原地不动，其余向它靠拢或散开。 */
function zoomed(view: View, factor: number, anchor: Point): View {
  const k = Math.min(4, Math.max(0.4, view.k * factor));
  return {
    k,
    x: anchor.x - ((anchor.x - view.x) / view.k) * k,
    y: anchor.y - ((anchor.y - view.y) / view.k) * k,
  };
}

interface Grab {
  readonly path: string | undefined;
  clientX: number;
  clientY: number;
  moved: boolean;
}

export function WikiGraph(props: {
  snapshot: WikiSnapshot;
  selected: string;
  onSelect: (path: string) => void;
}) {
  const [local, setLocal] = useState(true);
  const [view, setView] = useState<View>(IDENTITY);
  const [nudges, setNudges] = useState<ReadonlyMap<string, Point>>(new Map());
  const surface = useRef<SVGSVGElement>(null);
  const grab = useRef<Grab | undefined>(undefined);
  /*
   * 拖完手一松，浏览器还会补一个 `click`。不记下「刚刚那一下是拖动」的话，每次挪动
   * 节点都顺带把那一页打开了——用户想整理版面，得到的是一次跳转。
   */
  const dragged = useRef(false);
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
  const visible = useMemo(() => pages.slice(0, LIMIT), [pages]);
  const positions = useMemo(
    () =>
      layoutGraph(
        visible.map((page) => page.path),
        props.snapshot.links.flatMap((link) =>
          link.to === null ? [] : [[link.from, link.to] as const],
        ),
        WIDTH,
        HEIGHT,
      ),
    [visible, props.snapshot.links],
  );
  const pointOf = (path: string): Point | undefined => {
    const base = positions.get(path);
    const nudge = nudges.get(path);
    return base === undefined || nudge === undefined
      ? base
      : { x: base.x + nudge.x, y: base.y + nudge.y };
  };
  useEffect(() => {
    const element = surface.current;
    if (element === null) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const anchor = anchorOf(element, event.clientX, event.clientY) ?? {
        x: WIDTH / 2,
        y: HEIGHT / 2,
      };
      setView((current) => zoomed(current, event.deltaY < 0 ? 1.12 : 1 / 1.12, anchor));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);
  const onPointerMove = (event: PointerEvent_) => {
    const holding = grab.current;
    const metrics = metricsOf(surface.current);
    if (holding === undefined || metrics === undefined) {
      return;
    }
    const dx = (event.clientX - holding.clientX) / metrics.scale;
    const dy = (event.clientY - holding.clientY) / metrics.scale;
    holding.clientX = event.clientX;
    holding.clientY = event.clientY;
    holding.moved = holding.moved || Math.hypot(dx, dy) > 0.5;
    const path = holding.path;
    if (path === undefined) {
      setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
      return;
    }
    setNudges((current) => {
      const previous = current.get(path) ?? { x: 0, y: 0 };
      return new Map(current).set(path, {
        x: previous.x + dx / view.k,
        y: previous.y + dy / view.k,
      });
    });
  };
  const start = (event: PointerEvent_, path: string | undefined) => {
    dragged.current = false;
    grab.current = { path, clientX: event.clientX, clientY: event.clientY, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const zoom = (factor: number) =>
    setView((current) => zoomed(current, factor, { x: WIDTH / 2, y: HEIGHT / 2 }));
  return (
    <section className={styles.graph} aria-label="知识关系图">
      <div className={styles.graphTools}>
        <Switch checked={local} onChange={setLocal} aria-label="仅显示当前页面关联" />
        <span>仅当前页面关联</span>
        <span className={styles.muted}>{pages.length} 个页面</span>
        <span className={styles.graphSpacer} />
        <Tooltip title="缩小">
          <Button
            type="text"
            aria-label="缩小"
            icon={<Minus size={15} />}
            onClick={() => zoom(1 / 1.25)}
          />
        </Tooltip>
        <Tooltip title="放大">
          <Button
            type="text"
            aria-label="放大"
            icon={<Plus size={15} />}
            onClick={() => zoom(1.25)}
          />
        </Tooltip>
        <Tooltip title="复位">
          <Button
            type="text"
            aria-label="复位"
            icon={<ArrowsOut size={15} />}
            onClick={() => {
              setView(IDENTITY);
              setNudges(new Map());
            }}
          />
        </Tooltip>
      </div>
      {pages.length > LIMIT ? (
        <p role="status">当前显示前 80 个页面，请选择页面查看局部关系。</p>
      ) : null}
      {pages.length === 0 ? (
        <p>没有符合条件的知识页面。可关闭局部筛选，或交给 AI 补充页面链接。</p>
      ) : null}
      <svg
        ref={surface}
        className={styles.graphCanvas ?? ''}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        data-wiki-canvas="true"
        role="group"
        aria-label="页面之间的链接关系"
        onPointerDown={(event) => start(event, undefined)}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          dragged.current = grab.current?.moved === true;
          grab.current = undefined;
        }}
        onPointerCancel={() => {
          grab.current = undefined;
        }}
      >
        <g transform={`translate(${view.x}, ${view.y}) scale(${view.k})`}>
          {props.snapshot.links.map((link, index) => {
            const from = pointOf(link.from);
            const to = link.to === null ? undefined : pointOf(link.to);
            return from === undefined || to === undefined ? null : (
              <line
                key={index}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                className={styles.edge}
              />
            );
          })}
          {visible.map((page) => {
            const point = pointOf(page.path);
            const current = page.path === props.selected;
            return point === undefined ? null : (
              <g
                key={page.path}
                role="button"
                tabIndex={0}
                aria-label={page.title}
                aria-current={current ? 'page' : undefined}
                data-wiki-node={page.path}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  start(event, page.path);
                }}
                onClick={() => {
                  if (!dragged.current) {
                    props.onSelect(page.path);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    props.onSelect(page.path);
                  }
                }}
                transform={`translate(${point.x}, ${point.y})`}
              >
                <rect x={-70} y={-14} width={140} height={40} className={styles.hitTarget} />
                <circle
                  r={current ? 7 : 4.5}
                  className={current ? styles.nodeCurrent : styles.node}
                />
                <text y={20} textAnchor="middle">
                  {page.title.length > 18 ? `${page.title.slice(0, 18)}…` : page.title}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </section>
  );
}
