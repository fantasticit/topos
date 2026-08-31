import { Button } from 'antd';
import { ChevronRight, ListChecks } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { DockAvatar, DockServices } from './DockAvatar.js';
import { useContext } from 'react';
import type { UiServices } from '@topos/ui-extension';
import { activeDockViewOf, type DockDepends, type DockItem } from './active-dock.js';
import { assigneeToneOf, taskToneOf, assigneeLabelOf } from './view-helpers.js';
import type { DockRowInput } from './active-dock.js';
import type { WorkItemView } from '@topos/core/protocol';
import styles from './active-dock.module.css';

const NARROW_BREAKPOINT_PX = 1200;

const DOCK_HEADING = '当前活动';
const DOCK_PANEL_NAME = '活动面板';

function dockIdentityOf(item: DockItem): { tone: string; icon: string } {
  return { tone: item.tone, icon: item.icon };
}

function findRowAnchor(rowId: string): Element | null {
  const candidates = document.querySelectorAll('[data-dock-target]');
  for (const candidate of candidates) {
    if (candidate.getAttribute('data-dock-target') === rowId) {
      return candidate;
    }
  }
  return null;
}

function findTaskCardAnchor(rowId: string): Element | null {
  const cards = document.querySelectorAll('[data-dock-card-tasks]');
  for (const card of cards) {
    const ids = (card.getAttribute('data-dock-card-tasks') ?? '').split(',');
    if (ids.includes(rowId)) {
      return card;
    }
  }
  return null;
}

function expandTaskCardIfCollapsed(card: Element): void {
  if (card.getAttribute('data-process-open') === 'true') {
    return;
  }
  const toggle = card.querySelector('[data-process-toggle]');
  if (toggle instanceof HTMLElement) {
    toggle.click();
  }
}

function highlightElement(target: Element): void {
  const highlightClass = styles.highlight;
  if (highlightClass !== undefined) {
    target.classList.add(highlightClass);
  }
}

type DockNavigationOutcome = 'row' | 'card' | 'missing';

function navigateToDockTarget(rowId: string): DockNavigationOutcome {
  const row = findRowAnchor(rowId);
  if (row !== null) {
    row.scrollIntoView({ block: 'center' });
    highlightElement(row);
    return 'row';
  }
  const card = findTaskCardAnchor(rowId);
  if (card !== null) {
    expandTaskCardIfCollapsed(card);
    card.scrollIntoView({ block: 'center' });
    highlightElement(card);
    return 'card';
  }
  return 'missing';
}

function isNarrowViewport(breakpointPx: number): boolean {
  return window.innerWidth < breakpointPx;
}

function useIsNarrowViewport(breakpointPx: number): boolean {
  const [narrow, setNarrow] = useState(() => isNarrowViewport(breakpointPx));
  useEffect(() => {
    const onResize = () => setNarrow(isNarrowViewport(breakpointPx));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [breakpointPx]);
  return narrow;
}

function useExpandedDockState(
  items: readonly DockItem[],
): readonly [boolean, (next: boolean) => void] {
  const [expanded, setExpanded] = useState(false);
  const previousIdsRef = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const previous = previousIdsRef.current;
    const current = new Set(items.map((item) => item.rowId));
    const overlaps = [...current].some((id) => previous.has(id));
    if (current.size === 0 || (previous.size > 0 && !overlaps)) {
      setExpanded(false);
    }
    previousIdsRef.current = current;
  }, [items]);
  return [expanded, setExpanded];
}

function dependsTextOf(depends: DockDepends): string {
  const waiting = depends.waitingFor;
  if (depends.pending === 1) {
    return waiting === undefined ? '需先完成 1 项前置工作项' : `需先完成「${waiting}」`;
  }
  const counted = `需先完成 ${depends.pending} 项前置工作项`;
  return waiting === undefined ? counted : `${counted}，当前等待「${waiting}」`;
}

function DockDependsRow(props: { depends: DockDepends }) {
  const depends = props.depends;
  const text = dependsTextOf(depends);
  return (
    <span
      className={styles.rowDepends ?? ''}
      data-dock-row-depends=""
      data-depends-shape={depends.count > 1 ? 'join' : 'link'}
      data-depends-count={depends.count}
      data-depends-pending={depends.pending}
      title={text}
    >
      <span className={styles.dependsMark ?? ''} aria-hidden="true" />
      <span className={styles.dependsText ?? ''}>{text}</span>
    </span>
  );
}

function DockMetaRow(props: { item: DockItem }) {
  const item = props.item;
  const services = useContext(DockServices);
  const presentation =
    item.assignee === undefined ? undefined : services.presentation?.assignee(item.assignee);
  const assigneeLabel = presentation?.label ?? assigneeLabelOf(item.assignee);
  const assigneeTone =
    item.assignee === undefined ? undefined : (presentation?.tone ?? assigneeToneOf(item.assignee));
  const redundant = assigneeLabel === item.kindLabel;
  return (
    <span className={styles.rowMeta ?? ''} data-dock-row-meta="">
      <span className={styles.rowKind ?? ''} data-dock-row-kind="">
        {item.kindLabel}
      </span>
      {assigneeLabel === undefined || redundant ? null : (
        <span className={styles.rowBadge ?? ''} data-dock-row-badge="" data-tone={assigneeTone}>
          {assigneeLabel}
        </span>
      )}
    </span>
  );
}

function DockCardHead(props: { item: DockItem; identity: { tone: string; icon: string } }) {
  const { item, identity } = props;
  return (
    <>
      <span className={styles.rowAvatar ?? ''} data-dock-row-avatar="" aria-hidden="true">
        <DockAvatar agent={item.expert} icon={identity.icon} size={15} tone={identity.tone} />
      </span>
      <span className={styles.rowText ?? ''}>
        <span className={styles.rowTitle ?? ''} data-dock-row-title="" title={item.title}>
          {item.title}
        </span>
        <DockMetaRow item={item} />
      </span>
      {item.statusLabel === undefined ? null : (
        <span
          className={styles.rowStatus ?? ''}
          data-dock-row-status=""
          data-tone={taskToneOf(item.status)}
        >
          {item.statusLabel}
        </span>
      )}
    </>
  );
}

function DockRow(props: { item: DockItem; missing: boolean; onNavigate: (rowId: string) => void }) {
  const item = props.item;
  const identity = dockIdentityOf(item);
  return (
    <li className={styles.card ?? ''} data-dock-kind={item.kind} data-tone={identity.tone}>
      <Button
        type="text"
        className={styles.rowButton ?? ''}
        data-dock-row={item.rowId}
        data-tone={identity.tone}
        onClick={() => props.onNavigate(item.rowId)}
      >
        <DockCardHead item={item} identity={identity} />
      </Button>
      {item.depends === undefined ? null : <DockDependsRow depends={item.depends} />}
      {props.missing ? (
        <span className={styles.rowMissing ?? ''} data-dock-row-missing="" data-tone="amber">
          该条目不在当前对话记录中，可能来自其他会话或已超出显示范围
        </span>
      ) : null}
    </li>
  );
}

function DockProgressBar(props: { done: number; total: number }) {
  const { done, total } = props;
  const ratio = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <span
      className={styles.progress ?? ''}
      data-dock-progress=""
      data-progress-done={done}
      data-progress-total={total}
      aria-label={`工作项进度 ${done} / ${total}`}
      title={`工作项进度 ${done} / ${total}`}
    >
      <span className={styles.progressTrack ?? ''} aria-hidden="true">
        <span className={styles.progressFill ?? ''} style={{ width: `${ratio}%` }} />
      </span>
      <span className={styles.progressText ?? ''} aria-hidden="true">
        {done}/{total}
      </span>
    </span>
  );
}

export function ActiveDock(props: {
  rows: readonly DockRowInput[];
  tree?: readonly WorkItemView[];
  services?: UiServices;
}) {
  return (
    <DockServices.Provider value={props.services ?? {}}>
      <ActiveDockView {...props} />
    </DockServices.Provider>
  );
}

function ActiveDockView(props: { rows: readonly DockRowInput[]; tree?: readonly WorkItemView[] }) {
  const services = useContext(DockServices);
  const view = activeDockViewOf(props.rows, props.tree ?? [], services.presentation?.assignee);
  const items = view.items;
  const narrow = useIsNarrowViewport(NARROW_BREAKPOINT_PX);
  const [expanded, setExpanded] = useExpandedDockState(items);
  const [wideCollapsed, setWideCollapsed] = useState(false);
  const [missingRowId, setMissingRowId] = useState<string | null>(null);

  if (items.length === 0) {
    return null;
  }

  const handleNavigate = (rowId: string) => {
    const outcome = navigateToDockTarget(rowId);
    setMissingRowId(outcome === 'missing' ? rowId : null);
  };

  if (wideCollapsed || (narrow && !expanded)) {
    return (
      <Button
        type="default"
        className={styles.badge ?? ''}
        data-active-dock-badge=""

        aria-label={`展开${DOCK_PANEL_NAME}：${items.length} 项未完成`}
        icon={<ListChecks size={16} />}
        onClick={() => {
          setWideCollapsed(false);
          setExpanded(true);
        }}
      >
        <span className={styles.badgeLabel ?? ''}>{DOCK_HEADING}</span>
        <span className={styles.badgeCount ?? ''} data-active-dock-count="">
          {items.length}
        </span>
      </Button>
    );
  }

  return (
    <aside className={styles.panel ?? ''} data-active-dock="">
      <div className={styles.panelHead ?? ''}>
        <div className={styles.panelTitleRow ?? ''}>
          <span className={styles.panelTitle ?? ''} data-dock-heading="">
            {DOCK_HEADING}
          </span>
          <div className={styles.panelActions ?? ''}>
            <Button
              type="text"
              shape="circle"
              className={styles.collapseButton ?? ''}
              data-active-dock-collapse=""
              aria-label={`收起${DOCK_PANEL_NAME}`}
              icon={<ChevronRight size={14} />}
              onClick={() => {
                if (narrow) {
                  setExpanded(false);
                  return;
                }
                setWideCollapsed(true);
              }}
            />
          </div>
        </div>
        {view.progress.total === 0 ? null : (
          <DockProgressBar done={view.progress.done} total={view.progress.total} />
        )}
      </div>
      <ul className={styles.list ?? ''} data-active-dock-list="">
        {items.map((item) => (
          <DockRow
            key={item.rowId}
            item={item}
            missing={missingRowId === item.rowId}
            onNavigate={handleNavigate}
          />
        ))}
      </ul>
    </aside>
  );
}
