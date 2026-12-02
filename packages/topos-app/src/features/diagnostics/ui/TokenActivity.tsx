import { Tooltip } from 'antd';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { visibleActivityMonths } from '../model/activity-months.js';
import type { HeatCell } from '../model/profile-stats.js';
import styles from './profile-center.module.css';

/** 日期键按 UTC 解析，只取民用星期，不受当前设备时区二次换日影响。 */
export function TokenActivity({ cells }: { readonly cells: readonly HeatCell[] }) {
  const first = cells[0];
  const offset = first ? new Date(`${first.day}T00:00:00Z`).getUTCDay() : 0;
  const weeks = Math.ceil((offset + cells.length) / 7);
  const empty = cells.every((cell) => cell.count === 0);
  const candidates = useMemo(
    () =>
      cells.flatMap((cell, index) => {
        if (index !== 0 && !cell.day.endsWith('-01')) {
          return [];
        }
        return [
          {
            day: cell.day,
            column: Math.floor((index + offset) / 7) + 1,
            label: `${Number(cell.day.slice(5, 7))}月`,
          },
        ];
      }),
    [cells, offset],
  );
  const months = useMemo(
    () =>
      candidates.filter(
        (month, index) => !candidates.slice(index + 1).some((one) => one.column === month.column),
      ),
    [candidates],
  );
  const axis = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState<readonly string[] | null>(null);
  useLayoutEffect(() => {
    const element = axis.current;
    if (!element) {
      return undefined;
    }
    let active = true;
    const update = () => {
      const boxes = [...element.querySelectorAll<HTMLElement>('[data-activity-month]')].map(
        (node) => {
          const box = node.getBoundingClientRect();
          return { day: node.dataset.activityMonth!, left: box.left, right: box.right };
        },
      );
      if (!active || boxes.every((box) => box.right <= box.left)) {
        return;
      }
      const next = visibleActivityMonths(boxes);
      setVisible((previous) => (previous?.join() === next.join() ? previous : next));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    void document.fonts?.ready.then(update);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [months]);
  return (
    <div className={styles.activityScroll}>
      <div
        className={styles.activity}
        data-empty={empty}
        style={{ '--activity-weeks': Math.max(1, weeks) } as CSSProperties}
      >
        <div className={styles.months} ref={axis} aria-hidden="true">
          {months.map((month) => (
            <span
              key={month.day}
              data-activity-month={month.day}
              style={{
                gridColumn: month.column,
                visibility: visible !== null && !visible.includes(month.day) ? 'hidden' : undefined,
              }}
            >
              {month.label}
            </span>
          ))}
        </div>
        <div className={styles.weekdays} aria-hidden="true">
          {['日', '一', '二', '三', '四', '五', '六'].map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className={styles.heatmap} data-token-heatmap="">
          {Array.from({ length: offset }, (_, index) => (
            <span key={index} aria-hidden="true" />
          ))}
          {cells.map((cell) => (
            <Tooltip
              key={cell.day}
              title={`${cell.day} · ${cell.count.toLocaleString()} Token`}
              trigger={['hover', 'focus']}
              mouseEnterDelay={0}
            >
              <span
                className={styles.cell}
                tabIndex={0}
                aria-label={`${cell.day} · ${cell.count.toLocaleString()} Token`}
                data-heat-level={cell.level}
                data-token-cell={cell.day}
              />
            </Tooltip>
          ))}
        </div>
        <div className={styles.legend}>
          {empty ? <span>暂无用量记录</span> : null}
          <span>少</span>
          {[0, 1, 2, 3, 4].map((level) => (
            <span key={level} className={styles.cell} data-heat-level={level} />
          ))}
          <span>多</span>
        </div>
      </div>
    </div>
  );
}
