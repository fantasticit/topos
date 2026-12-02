import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import {
  ChevronDown as CaretDown,
  ChevronRight as CaretRight,
  Check,
  File,
  Folder,
  Link as LinkSimple,
} from '@topos/ui/icons.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@topos/ui/controls.js';

import type {
  WorkspaceBrowserEntry as Entry,
  WorkspaceBrowserPort,
} from '@/features/workspaces/model/workspace-browser.js';
import styles from './workspace-file-browser.module.css';
import { browserFailureMessageOf } from './workspace-preview-failure.js';

/** 「工作区文件」目录树的一层：按需展开、分页、筛选。从 `WorkspaceFileBrowser` 拆出，行为未变。 */
export function DirectoryNode(props: {
  browser: WorkspaceBrowserPort | undefined;
  workspaceId: string;
  path: string;
  name: string;
  depth: number;
  query: string;
  refreshKey: number;
  initiallyOpen?: boolean;
  /** 正文里的文件链接要打开的路径：沿途的目录逐级展开（design.md D4）。 */
  reveal: string | null;
  selected: string | null;
  onSelect: (entry: Entry, element: HTMLElement) => void;
}) {
  const [expanded, setExpanded] = useState(props.initiallyOpen ?? false);
  const [entries, setEntries] = useState<readonly Entry[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const normalizedQuery = props.query.trim().toLocaleLowerCase();
  const visibleEntries =
    normalizedQuery.length === 0
      ? entries
      : entries.filter(
          (entry) =>
            entry.kind === 'directory' || entry.name.toLocaleLowerCase().includes(normalizedQuery),
        );

  const load = useCallback(
    async (offset: number) => {
      if (!props.browser) {
        return;
      }
      const current = ++request.current;
      setLoading(true);
      setError(null);
      try {
        const result = await props.browser.list(props.workspaceId, props.path, offset);
        if (current !== request.current) {
          return;
        }
        setEntries((previous) =>
          offset === 0 ? result.entries : [...previous, ...result.entries],
        );
        setNextOffset(result.nextOffset);
      } catch (cause) {
        if (current === request.current) {
          setError(browserFailureMessageOf(cause));
        }
      } finally {
        if (current === request.current) {
          setLoading(false);
        }
      }
    },
    [props.browser, props.workspaceId, props.path],
  );

  useEffect(() => {
    if (expanded && nextOffset === 0 && entries.length === 0) {
      void load(0);
    }
    return () => {
      request.current += 1;
    };
  }, [expanded, load, nextOffset, entries.length]);

  useEffect(() => {
    if (props.path !== '' && props.reveal?.startsWith(`${props.path}/`)) {
      setExpanded(true);
    }
  }, [props.path, props.reveal]);

  useEffect(() => {
    if (props.query && !expanded) {
      setExpanded(true);
    }
  }, [expanded, props.query]);

  useEffect(() => {
    if (props.refreshKey === 0) {
      return;
    }
    request.current += 1;
    setEntries([]);
    setNextOffset(0);
    setError(null);
  }, [props.refreshKey]);

  return (
    <div>
      {props.path === '' ? null : (
        <Button
          type="text"
          htmlType="button"
          role="treeitem"
          data-directory-path={props.path}
          aria-expanded={expanded}
          className={styles.treeRow ?? ''}
          style={{ paddingInlineStart: 8 + props.depth * 14 }}
          title={props.name}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? <CaretDown size={14} /> : <CaretRight size={14} />}
          <Folder size={17} />
          <span className={styles.treeLabel}>{props.name}</span>
        </Button>
      )}
      {expanded ? (
        <div role="group">
          {visibleEntries.map((entry) =>
            entry.kind === 'directory' ? (
              <DirectoryNode
                key={entry.path}
                browser={props.browser}
                workspaceId={props.workspaceId}
                path={entry.path}
                name={entry.name}
                depth={props.depth + 1}
                query={props.query}
                refreshKey={props.refreshKey}
                reveal={props.reveal}
                selected={props.selected}
                onSelect={props.onSelect}
              />
            ) : (
              <Button
                key={entry.path}
                type="text"
                htmlType="button"
                role="treeitem"
                aria-selected={props.selected === entry.path}
                className={styles.treeRow ?? ''}
                data-selected={props.selected === entry.path}
                style={{ paddingInlineStart: 26 + props.depth * 14 }}
                disabled={entry.kind !== 'file'}
                title={entry.kind === 'link' ? '符号链接不可预览' : entry.name}
                onClick={(event) => props.onSelect(entry, event.currentTarget)}
              >
                {entry.kind === 'link' ? <LinkSimple size={17} /> : <File size={17} />}
                <span className={styles.treeLabel}>{entry.name}</span>
                {props.selected === entry.path ? (
                  <Check className={styles.selectionMark} size={14} aria-hidden />
                ) : null}
              </Button>
            ),
          )}
          {loading ? (
            <WaitSkeleton className={styles.feedback} label="正在读取目录" rows={2} />
          ) : null}
          {error ? (
            <div className={styles.feedback} role="alert">
              <span>{error}</span>
              <Button type="text" htmlType="button" onClick={() => void load(nextOffset ?? 0)}>
                重试
              </Button>
            </div>
          ) : null}
          {!loading && !error && entries.length === 0 && nextOffset === null ? (
            <p className={styles.feedback}>此目录没有文件</p>
          ) : null}
          {nextOffset !== null && nextOffset > 0 && !loading ? (
            <Button
              className={styles.more ?? ''}
              type="text"
              htmlType="button"
              onClick={() => void load(nextOffset)}
            >
              加载更多
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
