import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ItemKind, RepositoryItem } from '../reader.js';
import { itemStatus } from './controls.js';

export interface ListPosition {
  readonly scroll: number;
  readonly item?: number | undefined;
  readonly offset?: number | undefined;
}

export function capturePosition(list: HTMLElement | null): ListPosition {
  if (list === null) {
    return { scroll: 0 };
  }
  const top = list.getBoundingClientRect().top;
  const focused = list.contains(document.activeElement) ? document.activeElement : null;
  const row =
    focused instanceof HTMLButtonElement
      ? focused
      : [...list.querySelectorAll<HTMLButtonElement>('[data-item]')].find(
          (one) => one.getBoundingClientRect().bottom > top,
        );
  return {
    scroll: list.scrollTop,
    item: row === undefined ? undefined : Number(row.dataset['item']),
    offset: row === undefined ? undefined : row.getBoundingClientRect().top - top,
  };
}

function updatedAt(value?: string): string {
  const time = Date.parse(value ?? '');
  if (Number.isNaN(time)) {
    return '';
  }
  const mins = Math.floor((Date.now() - time) / 60_000);
  if (mins < 60) {
    return mins < 1 ? '刚刚' : `${mins} 分钟前`;
  }
  if (mins < 24 * 60) {
    return `${Math.floor(mins / 60)} 小时前`;
  }
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(time);
}

export function RepositoryItems(props: {
  readonly kind: ItemKind;
  readonly items: readonly RepositoryItem[];
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly position: ListPosition | undefined;
  readonly focus: number | undefined;
  readonly open: (number: number) => void;
  readonly onFocusRestored: () => void;
}) {
  const { kind, items, listRef, position, focus, open, onFocusRestored } = props;
  const last = useRef<ListPosition | undefined>(undefined);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null) {
      return;
    }
    const anchor = last.current ?? position;
    const row = list.querySelector<HTMLElement>(`[data-item="${anchor?.item}"]`);
    list.scrollTop = anchor?.scroll ?? 0;
    if (row !== null && anchor?.offset !== undefined) {
      list.scrollTop +=
        row.getBoundingClientRect().top - list.getBoundingClientRect().top - anchor.offset;
    }
    if (focus !== undefined) {
      (list.querySelector<HTMLElement>(`[data-item="${focus}"]`) ?? list).focus({
        preventScroll: true,
      });
      onFocusRestored();
    }
  }, [items, listRef, position, focus, onFocusRestored]);
  return (
    <div
      className="item-scroll"
      ref={listRef}
      tabIndex={0}
      aria-label={kind === 'issues' ? 'Issue 列表' : 'PR 列表'}
      onScroll={() => {
        last.current = capturePosition(listRef.current);
      }}
    >
      {items.map((item) => {
        const { Icon, label } = itemStatus(item.state, kind);
        return (
          <button
            type="button"
            className="item"
            key={item.number}
            data-item={item.number}
            onClick={() => open(item.number)}
          >
            <Icon size={16} className={`state-${item.state}`} role="img" aria-label={label} />
            <span className="number">#{item.number}</span>
            <span className="item-title">{item.title}</span>
            <span className="time">{updatedAt(item.updatedAt)}</span>
          </button>
        );
      })}
    </div>
  );
}
