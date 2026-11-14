import { Skeleton } from 'antd';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { useEffect, useMemo, useRef } from 'react';
import { CaretDoubleUp, Minus, CaretDown } from '@phosphor-icons/react';
import { calendarPreview, inactiveItem, PRIORITY_LABEL } from '../model/calendar-preview.js';
import { dayDate, localDay, monthDays, type CalendarItem } from '../model/calendar.js';
import styles from './calendar.module.css';
export function CalendarMonth({
  day,
  items,
  loading = false,
  onSelect,
  onOpen,
}: {
  day: string;
  items: readonly CalendarItem[];
  loading?: boolean;
  onSelect: (day: string) => void;
  onOpen?: (day: string) => void;
}) {
  const placeholder = useWaitIndicator(loading, undefined, 0) && loading;
  const grid = useRef<HTMLDivElement>(null);
  const keyboardFocus = useRef(false);
  const grouped = useMemo(() => calendarPreview(items), [items]);
  useEffect(() => {
    if (keyboardFocus.current) {
      grid.current?.querySelector<HTMLButtonElement>(`[data-day="${day}"]`)?.focus();
      keyboardFocus.current = false;
    }
  }, [day]);
  const today = localDay(new Date());
  return (
    <div className={styles.grid ?? ''} ref={grid} aria-label="月份日期">
      {['一', '二', '三', '四', '五', '六', '日'].map((label) => (
        <div className={styles.weekday ?? ''} key={label}>
          {label}
        </div>
      ))}
      {monthDays(day).map((date) => {
        const entries = grouped.get(date) ?? [];
        const count = entries.length;
        return (
          <button
            type="button"
            key={date}
            className={styles.day ?? ''}
            data-day={date}
            data-outside={date.slice(0, 7) !== day.slice(0, 7)}
            aria-pressed={date === day}
            aria-current={date === today ? 'date' : undefined}
            aria-label={
              loading
                ? date
                : `${date}，${count} 项事项${count ? `，${entries.slice(0, 3).map(itemLabel).join('；')}` : ''}`
            }
            tabIndex={date === day ? 0 : -1}
            onClick={() => (onOpen ?? onSelect)(date)}
            onKeyDown={(event) => {
              const delta = (
                { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<
                  string,
                  number
                >
              )[event.key];
              if (delta === undefined) {
                return;
              }
              event.preventDefault();
              const next = dayDate(date);
              next.setDate(next.getDate() + delta);
              keyboardFocus.current = true;
              onSelect(localDay(next));
            }}
          >
            <time className={styles.dateNumber ?? ''} dateTime={date} data-today={date === today}>
              {Number(date.slice(-2))}
            </time>
            <span className={styles.dayEntries ?? ''}>
              {placeholder ? <Skeleton active title={false} paragraph={{ rows: 1 }} /> : null}
              {entries.slice(0, 3).map((item) => {
                const Icon = { high: CaretDoubleUp, normal: Minus, low: CaretDown }[item.priority];
                const label = itemLabel(item);
                return (
                  <span
                    key={item.id}
                    className={styles.dayEntry ?? ''}
                    data-priority={item.priority}
                    data-inactive={inactiveItem(item)}
                    title={label}
                    aria-label={label}
                  >
                    <Icon size={12} weight="bold" aria-hidden="true" />
                    <span className={styles.dayTitle ?? ''}>{item.title}</span>
                  </span>
                );
              })}
              {count > 3 ? (
                <span
                  className={styles.dayMore ?? ''}
                  title="选择日期查看全部事项"
                  aria-label="选择日期查看全部事项"
                >
                  …
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function itemLabel(item: CalendarItem) {
  const state = item.source?.cancelled ? '已取消，' : '';
  const completed = item.status === 'done' ? '已完成，' : '';
  return `${state}${completed}${PRIORITY_LABEL[item.priority]}：${item.title}`;
}
