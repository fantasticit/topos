/**
 * 设置项级搜索（U27 / S13）。
 *
 * 页面注册时声明条目级搜索项（标题、关键词、锚点）；搜索结果分「设置项」（带路径）与「页面」两组，
 * `↑` `↓` 选结果、`Enter` 跳转。选中设置项后跳到所在页，让对应设置行里的控件获得焦点并描边 1.2 秒；
 * 减少动态效果时描边不淡出，保持到焦点离开。
 */
import { useEffect, useState, type KeyboardEvent, type RefObject } from 'react';
import { Button } from '@topos/ui/controls.js';
import type { SettingsNavItem, SettingsNavSection, SettingsPane } from './settings-nav.js';
import { flatSettingsItems } from './settings-nav.js';
import { settingsNavIcon } from './settings-nav-icon.js';
import styles from './app-settings.module.css';

/** 命中控件描边停留多久。 */
export const SETTINGS_ITEM_FLASH_MS = 1200;

export interface SettingsItemHit {
  readonly tab: SettingsPane;
  readonly id: string;
  readonly title: string;
  /** 所在页的路径，段名用界面上的真实名字。 */
  readonly path: string;
}

/** 一次跳转请求；`seq` 让重复选同一项也能再闪一次。 */
export interface SettingsItemTarget {
  readonly tab: SettingsPane;
  readonly id: string;
  readonly seq: number;
}

const matches = (needle: string, words: readonly (string | undefined)[]) =>
  words.join(' ').toLocaleLowerCase().includes(needle);

export function settingsItemHits(
  nav: readonly SettingsNavSection[],
  needle: string,
): readonly SettingsItemHit[] {
  if (needle === '') {
    return [];
  }
  const pages = flatSettingsItems(nav);
  return pages.flatMap((page) =>
    (page.items ?? [])
      .filter((item) => matches(needle, [item.title, ...(item.keywords ?? [])]))
      .map((item) => ({
        tab: page.key,
        id: item.id,
        title: item.title,
        path: pathOf(page, pages),
      })),
  );
}

function pathOf(page: SettingsNavItem, pages: readonly SettingsNavItem[]): string {
  const parent = pages.find((one) => one.key === page.parent);
  return parent === undefined ? page.title : `${parent.title} → ${page.title}`;
}

/** 搜索框的方向键与回车：在两组结果的合并序列上移动。 */
export function useSearchCursor(
  count: number,
  query: string,
  onEnter: (index: number) => void,
): { readonly active: number; readonly onKeyDown: (event: KeyboardEvent) => void } {
  const [cursor, setCursor] = useState({ query, active: 0 });
  const active = cursor.query === query ? Math.min(cursor.active, Math.max(count - 1, 0)) : 0;
  const onKeyDown = (event: KeyboardEvent) => {
    if (count === 0 || query.trim() === '') {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setCursor({ query, active: (active + step + count) % count });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      onEnter(active);
    }
  };
  return { active, onKeyDown };
}

export function SettingsSearchResults(props: {
  items: readonly SettingsItemHit[];
  pages: readonly SettingsNavItem[];
  active: number;
  current: SettingsPane;
  onPickItem: (hit: SettingsItemHit) => void;
  onPickPage: (key: SettingsPane) => void;
}) {
  if (props.items.length === 0 && props.pages.length === 0) {
    return (
      <p className={styles.searchEmpty} role="status" data-settings-search-empty="true">
        没有匹配的设置项。请尝试其他关键词。
      </p>
    );
  }
  return (
    <div className={styles.searchResults} data-settings-search-results="true">
      {props.items.length === 0 ? null : (
        <>
          <p className={styles.searchGroupTitle}>设置项</p>
          {props.items.map((hit, index) => (
            <Button
              key={`${hit.tab}:${hit.id}`}
              type="text"
              className={styles.searchItem ?? ''}
              data-settings-search-item={`${hit.tab}:${hit.id}`}
              data-search-active={String(props.active === index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => props.onPickItem(hit)}
            >
              <span>{hit.title}</span>
              <small>{hit.path}</small>
            </Button>
          ))}
        </>
      )}
      {props.pages.length === 0 ? null : (
        <>
          <p className={styles.searchGroupTitle}>页面</p>
          {props.pages.map((page, index) => (
            <Button
              key={page.key}
              type="text"
              icon={settingsNavIcon(page)}
              aria-current={props.current === page.key ? 'page' : undefined}
              data-settings-pane={page.key}
              data-search-active={String(props.active === props.items.length + index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => props.onPickPage(page.key)}
            >
              {page.title}
            </Button>
          ))}
        </>
      )}
    </div>
  );
}

const FOCUSABLE = [
  'input:not([disabled]):not([type="hidden"])',
  'button:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');
/** 目标页可能晚一拍挂载：按 tick 轮询，最多等这么多次。 */
const FIND_TICK_MS = 50;
const FIND_TICKS = 40;

/** 跳到设置项后聚焦其控件并描边；减少动态效果时描边保持到焦点离开。 */
export function useSettingsItemFocus(
  content: RefObject<HTMLElement | null>,
  tab: SettingsPane,
  target: SettingsItemTarget | undefined,
): void {
  useEffect(() => {
    if (target === undefined || target.tab !== tab) {
      return;
    }
    let ticks = 0;
    let finder: number | undefined;
    let fade: number | undefined;
    let control: HTMLElement | undefined;
    const clear = () => control?.removeAttribute('data-settings-flash');
    const attempt = () => {
      /* 标识是注册数据，不拼进选择器。 */
      const page = Array.from(
        content.current?.querySelectorAll<HTMLElement>('[data-settings-page]') ?? [],
      ).find((one) => one.dataset.settingsPage === tab);
      const row = Array.from(
        page?.querySelectorAll<HTMLElement>('[data-settings-item]') ?? [],
      ).find((one) => one.dataset.settingsItem === target.id);
      if (row === undefined) {
        ticks += 1;
        finder = ticks < FIND_TICKS ? window.setTimeout(attempt, FIND_TICK_MS) : undefined;
        return;
      }
      control = row.querySelector<HTMLElement>(FOCUSABLE) ?? row;
      if (control === row) {
        row.tabIndex = -1;
      }
      control.scrollIntoView?.({ block: 'center' });
      control.setAttribute('data-settings-flash', 'true');
      control.focus({ preventScroll: true });
      control.addEventListener('blur', clear, { once: true });
      if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        fade = window.setTimeout(clear, SETTINGS_ITEM_FLASH_MS);
      }
    };
    attempt();
    return () => {
      window.clearTimeout(finder);
      window.clearTimeout(fade);
      control?.removeEventListener('blur', clear);
      clear();
    };
  }, [content, tab, target]);
}
