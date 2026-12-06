import { SettingsPageActionsHost } from '@/shared/ui/SettingsPageActions.js';
import { settingsTargetOf, settingsSearchSection } from './settings-target.js';
import { windowEdits } from '@/shared/ui/window-edit-state.js';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BackButton, BackHeading } from '@topos/ui/shared/ui/BackButton.js';
import { Button } from '@topos/ui/controls.js';
import { SearchField } from '@topos/ui/shared/ui/v6-controls.js';
import { EditorDialog } from '@topos/ui/shared/ui/TaskDialogs.js';
import { openOverlayCount } from '@topos/ui/shared/ui/overlay-registry.js';
import type { SettingsNavSection, SettingsNavItem, SettingsPane } from './settings-nav.js';
import type { SettingsPageContext, SettingsPageRegistration } from './settings-registry.js';
import styles from './app-settings.module.css';
import { flatSettingsItems } from './settings-nav.js';
import { settingsNavIcon } from './settings-nav-icon.js';
import { PageToolbar } from '@topos/ui/shared/ui/PageToolbar.js';
import {
  SettingsSearchResults,
  settingsItemHits,
  useSearchCursor,
  useSettingsItemFocus,
  type SettingsItemHit,
  type SettingsItemTarget,
} from './settings-item-search.js';

export interface SettingsShellProps {
  readonly open: boolean;
  readonly tab: SettingsPane;
  readonly section?: string | undefined;
  readonly nav: readonly SettingsNavSection[];
  readonly pages: readonly SettingsPageRegistration[];
  readonly notice?: string | undefined;
  readonly actions?: ReactNode;
  readonly retained: ReactNode;
  readonly renderPage: (tab: SettingsPane) => ReactNode;
  readonly onPick: (tab: SettingsPane, section?: string) => void;
  readonly onClose: () => void;
}

/** 仅保留访问过的页面；不预先挂载所有功能，也不冻结隐藏页面的宿主更新。 */
export function SettingsShell(props: SettingsShellProps) {
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState(props.section);
  const [requestedSection, setRequestedSection] = useState(props.section);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (requestedSection !== props.section || wasOpen !== props.open) {
    setRequestedSection(props.section);
    setWasOpen(props.open);
    if (props.open) {
      setSection(props.section);
    }
  }
  const [visited, setVisited] = useState<readonly SettingsPane[]>([]);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const dirty = useRef(new Set<string>());
  const draftId = useId();
  useEffect(() => () => windowEdits.remove(draftId), [draftId]);
  const dirtySetters = useRef(new Map<string, (value: boolean) => void>());
  const content = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const navScroll = useRef({ top: 0, left: 0 });
  useLayoutEffect(() => {
    if (props.open && nav.current) {
      nav.current.scrollTop = navScroll.current.top;
      nav.current.scrollLeft = navScroll.current.left;
      const selected = nav.current.querySelector<HTMLElement>('[aria-current="page"]');
      const bounds = nav.current.getBoundingClientRect();
      const item = selected?.getBoundingClientRect();
      if (item && (item.top < bounds.top || item.bottom > bounds.bottom)) {
        selected?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    }
  }, [props.tab, props.open]);
  const scroll = useRef(new Map<string, number>());
  const previousPage = useRef<{ tab: string; open: boolean } | undefined>(undefined);
  const current = props.nav.flatMap((group) => group.items).find((item) => item.key === props.tab);
  const navigate = (tab: SettingsPane, anchor?: string) => {
    if (content.current !== null) {
      scroll.current.set(props.tab, content.current.scrollTop);
    }
    const target = settingsTargetOf(tab, anchor);
    if (target.section === undefined) {
      props.onPick(target.tab);
    } else {
      props.onPick(target.tab, target.section);
    }
    setSection(target.section);
  };
  const guarded = (action: () => void) => {
    if (dirty.current.size > 0) {
      setPending(() => action);
    } else {
      action();
    }
  };
  useEffect(() => {
    if (props.open) {
      setVisited((previous) =>
        previous.includes(props.tab) ? previous : [...previous, props.tab],
      );
    }
  }, [props.open, props.tab]);
  useLayoutEffect(() => {
    const node = content.current;
    if (!props.open || node === null) {
      previousPage.current = { tab: props.tab, open: props.open };
      return;
    }
    const entering = !previousPage.current?.open || previousPage.current.tab !== props.tab;
    previousPage.current = { tab: props.tab, open: props.open };
    if (entering) {
      node.scrollTop = scroll.current.get(props.tab) ?? 0;
    }
    const anchor = section ?? props.section;
    if (anchor !== undefined) {
      const target = Array.from(node.querySelectorAll<HTMLElement>('[data-settings-section]')).find(
        (element) => element.dataset.settingsSection === anchor,
      );
      if (target !== undefined && target.dataset.settingsScrollBehavior !== 'preserve') {
        node.scrollTop += target.getBoundingClientRect().top - node.getBoundingClientRect().top;
      }
      target?.focus({ preventScroll: true });
    }
  }, [props.tab, props.open, section, props.section]);
  useSettingsFocus(props.open, content, () => guarded(props.onClose));
  const [itemTarget, setItemTarget] = useState<SettingsItemTarget>();
  useSettingsItemFocus(content, props.tab, props.open ? itemTarget : undefined);
  useEffect(() => {
    const available = new Set(props.nav.flatMap((group) => group.items.map((item) => item.key)));
    for (const tab of dirty.current) {
      if (!available.has(tab)) {
        dirty.current.delete(tab);
      }
    }
    windowEdits.update(draftId, dirty.current.size > 0, 0);
  }, [props.nav, draftId]);
  const shownPages = props.open && !visited.includes(props.tab) ? [...visited, props.tab] : visited;
  const needle = query.trim().toLocaleLowerCase();
  const itemHits = settingsItemHits(props.nav, needle);
  const navigation = flatSettingsItems(props.nav)
    .filter(
      (item) =>
        (needle !== '' || item.parent === undefined) &&
        [item.title, item.description, ...(item.keywords ?? [])]
          .join(' ')
          .toLocaleLowerCase()
          .includes(needle),
    )
    .map((item) => ({
      ...item,
      group: props.nav.find((group) => group.items.some((one) => one.key === item.key)),
    }));
  const pickPage = (key: SettingsPane) =>
    guarded(() => navigate(key, settingsSearchSection(key, query)));
  const pickItem = (hit: SettingsItemHit) =>
    guarded(() => {
      navigate(hit.tab);
      setItemTarget((previous) => ({ tab: hit.tab, id: hit.id, seq: (previous?.seq ?? 0) + 1 }));
    });
  const cursor = useSearchCursor(itemHits.length + navigation.length, query, (index) => {
    const hit = itemHits[index];
    const page = navigation[index - itemHits.length];
    if (hit !== undefined) {
      pickItem(hit);
    } else if (page !== undefined) {
      pickPage(page.key);
    }
  });
  return (
    <section
      className={styles.shell}
      hidden={!props.open}
      inert={!props.open}
      aria-label="设置"
      data-settings-shell
      tabIndex={-1}
    >
      <div className={styles.overlay}>
        <aside className={styles.sidebar}>
          <header className={styles.topbar} data-tauri-drag-region>
            <BackHeading onClick={() => guarded(props.onClose)}>设置</BackHeading>
            <SearchField
              label="搜索设置"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={cursor.onKeyDown}
              placeholder="搜索设置"
              aria-label="搜索设置"
            />
          </header>
          <nav
            className={styles.nav}
            ref={nav}
            onScroll={(event) => {
              navScroll.current = {
                top: event.currentTarget.scrollTop,
                left: event.currentTarget.scrollLeft,
              };
            }}
            aria-label="设置栏目"
          >
            {needle === '' ? (
              <SettingsNavigationEntries
                items={navigation}
                active={props.tab}
                parent={current?.parent}
                onPick={pickPage}
              />
            ) : (
              <SettingsSearchResults
                items={itemHits}
                pages={navigation}
                active={cursor.active}
                current={props.tab}
                onPickItem={pickItem}
                onPickPage={pickPage}
              />
            )}
          </nav>
        </aside>
        <section className={styles.body}>
          <header className={styles.header} data-settings-header>
            <div className={styles.track} data-settings-track="header">
              <div className={styles.headerCopy}>
                {current?.parent === undefined ? null : (
                  <BackButton onClick={() => guarded(() => navigate(current.parent!))}>
                    返回
                    {props.nav
                      .flatMap((group) => group.items)
                      .find((item) => item.key === current.parent)?.title ?? '设置'}
                  </BackButton>
                )}
                <h1>{current?.title}</h1>
                {current?.description ? (
                  <p>{current.description.replace(/[。.!！?？]?$/, '。')}</p>
                ) : null}
              </div>
              <PageToolbar className={styles.headerActions} ref={setActionsHost}>
                {props.actions}
              </PageToolbar>
            </div>
          </header>
          <SettingsPageActionsHost.Provider value={actionsHost}>
            <div
              className={styles.content}
              ref={content}
              onScroll={(event) => scroll.current.set(props.tab, event.currentTarget.scrollTop)}
              data-settings-scroll
              tabIndex={-1}
            >
              {shownPages
                .filter((tab) =>
                  props.nav.some((group) =>
                    group.items.some((item) => item.key === tab && item.surface === undefined),
                  ),
                )
                .map((tab) => {
                  const Page = props.pages.find((page) => page.id === tab)?.component;
                  let setDirty = dirtySetters.current.get(tab);
                  if (setDirty === undefined) {
                    setDirty = (value: boolean) => {
                      if (value) {
                        dirty.current.add(tab);
                      } else {
                        dirty.current.delete(tab);
                      }
                      windowEdits.update(draftId, dirty.current.size > 0, 0);
                    };
                    dirtySetters.current.set(tab, setDirty);
                  }
                  const context: SettingsPageContext = {
                    tab,
                    section: tab === props.tab ? (section ?? props.section) : undefined,
                    visible: props.open && tab === props.tab,
                    navigate: (target, anchor) => guarded(() => navigate(target, anchor)),
                    setDirty,
                  };
                  return (
                    <div
                      key={tab}
                      hidden={tab !== props.tab}
                      inert={tab !== props.tab}
                      data-settings-page={tab}
                      className={`${styles.page} ${styles.track}`}
                    >
                      {Page === undefined ? props.renderPage(tab) : <Page {...context} />}
                    </div>
                  );
                })}
              {props.retained}
            </div>
          </SettingsPageActionsHost.Provider>
          {props.notice === undefined ? null : <div role="status">{props.notice}</div>}
        </section>
      </div>
      <EditorDialog
        title="离开设置？"
        open={pending !== null}
        onClose={() => setPending(null)}
        onSubmit={async () => {
          pending?.();
        }}
        submitLabel="保留草稿并离开"
      >
        未保存的输入将保留在当前窗口，返回后可继续编辑。
      </EditorDialog>
    </section>
  );
}

function useSettingsFocus(
  open: boolean,
  content: { readonly current: HTMLDivElement | null },
  close: () => void,
): void {
  const handler = useRef(close);
  handler.current = close;
  useEffect(() => {
    if (!open) {
      return;
    }
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // 深链保留目标焦点；普通入口进入设置容器，不触发搜索输入态。
    const shell = content.current?.closest<HTMLElement>('section[data-settings-shell]');
    if (openOverlayCount() === 0 && !shell?.contains(document.activeElement)) {
      shell?.focus({ preventScroll: true });
    }

    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        openOverlayCount() > 0 ||
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest('[role=menu], [role=listbox]') !== null)
      ) {
        return;
      }
      event.preventDefault();
      handler.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus({ preventScroll: true });
    };
  }, [open, content]);
}

/** 全部分组在同一个滚动区，当前项按最近边界进入可见范围。 */
function SettingsNavigationEntries(props: {
  items: readonly (SettingsNavItem & { group: SettingsNavSection | undefined })[];
  active: SettingsPane;
  parent: SettingsPane | undefined;
  onPick: (key: SettingsPane) => void;
}) {
  return (
    <div className={styles.navSection}>
      {props.items.map((item, index) => (
        <div key={item.key} className={styles.navEntry} data-settings-nav-group={item.group?.id}>
          {item.group?.title &&
          (index === 0 || item.group.id !== props.items[index - 1]?.group?.id) ? (
            <p className={styles.navGroupTitle}>{item.group.title}</p>
          ) : null}
          <Button
            type="text"
            icon={settingsNavIcon(item)}
            aria-current={props.active === item.key ? 'page' : undefined}
            data-settings-pane={item.key}
            data-active={String(props.active === item.key)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => props.onPick(item.key)}
          >
            {item.title}
          </Button>
        </div>
      ))}
    </div>
  );
}
