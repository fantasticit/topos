import { BackButton } from './BackButton.js';
import { useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ActionButton, ChoiceStrip, type ChoiceItem } from './v6-controls.js';
import { CollectionSearch, CollectionSearchHost } from './CollectionSearch.js';
import { PageToolbar, type PageToolbarProps } from './PageToolbar.js';
import { EmptyState } from './EmptyState.js';
import { WaitSkeleton } from './WaitSkeleton.js';
import styles from './collection-shell.module.css';

export interface CollectionFilter {
  readonly value: string;
  readonly items: readonly ChoiceItem[];
  readonly onChange: (value: string) => void;
  readonly label: string;
}
export interface CollectionShellProps {
  readonly title: string;
  readonly headingPresentation?: 'section' | 'toolbar' | 'hidden' | 'introduction';
  readonly frame?: 'standard' | 'catalog';
  readonly headingCount?: number;
  readonly searchPresentation?: 'field' | 'expandable';
  readonly tabActions?: ReactNode;
  readonly scopeActions?: ReactNode;
  readonly headingActions?: ReactNode;
  readonly description?: ReactNode;
  readonly segments?: CollectionFilter;
  readonly tabs?: CollectionFilter;
  readonly categories?: CollectionFilter;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly actions?: ReactNode;
  readonly secondaryAction?: PageToolbarProps['secondary'];
  readonly primaryAction?: PageToolbarProps['primary'];
  readonly layout?: 'cards' | 'rows';
  readonly status: 'ready' | 'loading' | 'empty' | 'error' | 'no-results';
  readonly empty?: {
    readonly title: string;
    readonly description?: string;
    readonly action?: ReactNode;
    readonly icons?: readonly ReactNode[];
  };
  readonly error?: { readonly message: string; readonly retry: () => void };
  readonly children: ReactNode;
  readonly detail?: { readonly content: ReactNode; readonly onBack: () => void } | undefined;
}
/** 内容由贡献者拥有；列表保持挂载，详情返回不重置筛选与滚动。 */
export function CollectionShell(props: CollectionShellProps) {
  const searchHost = useContext(CollectionSearchHost);
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const focus = useRef<HTMLElement | null>(null);
  const showingDetail = props.detail !== undefined;
  useLayoutEffect(() => {
    if (showingDetail) {
      focus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      return;
    }
    if (list.current !== null) {
      list.current.scrollTop = scroll.current;
    }
    focus.current?.focus({ preventScroll: true });
  }, [showingDetail]);
  const actions = (
    <>
      {props.scopeActions === undefined ? null : (
        <div className={styles.scopeActions}>{props.scopeActions}</div>
      )}
      {props.actions}
    </>
  );
  return (
    <section
      className={styles.shell}
      data-frame={props.frame ?? 'standard'}
      aria-label={props.title}
    >
      <div hidden={showingDetail} inert={showingDetail} className={styles.listFrame}>
        <header
          className={styles.toolbar}
          data-tauri-drag-region
          hidden={
            searchHost !== null &&
            props.headingPresentation === 'hidden' &&
            props.segments === undefined &&
            props.actions === undefined &&
            props.secondaryAction === undefined &&
            props.primaryAction === undefined
          }
        >
          {props.segments === undefined ? null : <ChoiceStrip {...props.segments} />}
          {props.headingPresentation !== 'hidden' ? <CollectionHeading {...props} /> : null}
          <PageToolbar
            className={styles.tools}
            search={
              <CollectionSearch
                label={`搜索${props.title}`}
                query={props.query}
                onQuery={props.onQuery}
                presentation={props.searchPresentation ?? 'expandable'}
              />
            }
            secondary={props.secondaryAction}
            primary={props.primaryAction}
          >
            {props.frame === 'catalog' ? (
              <div className={styles.catalogActions}>{actions}</div>
            ) : (
              actions
            )}
          </PageToolbar>
        </header>
        {props.tabs === undefined && props.tabActions === undefined ? null : (
          <div className={styles.tabBar}>
            {props.tabs === undefined ? null : <ChoiceStrip {...props.tabs} kind="tabs" />}
            {props.tabActions === undefined ? null : (
              <div className={styles.tabActions}>{props.tabActions}</div>
            )}
          </div>
        )}
        {props.categories === undefined ? null : (
          <ChoiceStrip {...props.categories} kind="filter" />
        )}
        <div
          className={styles.scroll}
          data-collection-scroll
          tabIndex={0}
          ref={list}
          onScroll={(event) => {
            scroll.current = event.currentTarget.scrollTop;
          }}
        >
          <CollectionContent {...props} />
        </div>
      </div>
      {showingDetail ? (
        <div className={styles.detail}>
          <header>
            <BackButton onClick={props.detail?.onBack}>返回列表</BackButton>
          </header>
          <div className={styles.scroll}>{props.detail?.content}</div>
        </div>
      ) : null}
    </section>
  );
}
function CollectionContent(props: CollectionShellProps) {
  if (props.status === 'loading') {
    return <WaitSkeleton label="正在加载" rows={6} />;
  }
  if (props.status === 'error') {
    return (
      <EmptyState
        title="加载失败"
        description={props.error?.message}
        action={
          props.error === undefined ? undefined : (
            <ActionButton onClick={props.error.retry}>重试</ActionButton>
          )
        }
      />
    );
  }
  if (props.status === 'empty') {
    return (
      <EmptyState
        title={props.empty?.title ?? '暂无内容'}
        description={props.empty?.description}
        action={props.empty?.action}
        icons={props.empty?.icons}
      />
    );
  }
  if (props.status === 'no-results') {
    return (
      <EmptyState
        title="没有符合条件的结果"
        action={<ActionButton onClick={() => props.onQuery('')}>清除搜索</ActionButton>}
      />
    );
  }
  return (
    <div className={styles.grid} data-layout={props.layout ?? 'cards'}>
      {props.children}
    </div>
  );
}

function CollectionHeading(props: CollectionShellProps) {
  return (
    <div
      className={styles.heading}
      data-introduction={props.headingPresentation === 'introduction'}
    >
      <div className={styles.headingCopy}>
        <div className={styles.titleLine}>
          <h1>{props.title}</h1>
          {props.headingCount === undefined ? null : <span>{props.headingCount} 项</span>}
        </div>
        {props.description === undefined ? null : <p>{props.description}</p>}
      </div>
      {props.headingActions === undefined ? null : (
        <div className={styles.headingActions}>{props.headingActions}</div>
      )}
    </div>
  );
}
