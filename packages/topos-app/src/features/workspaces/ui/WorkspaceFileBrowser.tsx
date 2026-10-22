import {
  ArrowClockwise,
  CaretDown,
  CaretRight,
  Check,
  File,
  Folder,
  FolderOpen,
  LinkSimple,
  MagnifyingGlass,
  X,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from 'antd';

import { FilePreviewPane, type RetrievedPayload } from '@/features/file-preview/index.js';
import type {
  WorkspaceBrowserEntry as Entry,
  WorkspaceBrowserPort,
} from '@/features/workspaces/model/workspace-browser.js';
import styles from './workspace-file-browser.module.css';

type Preview = RetrievedPayload & { id: string; name: string; mediaPreviewToken?: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '读取失败，请重试。';
}

function closestVisibleDirectory(
  panel: HTMLElement | null,
  filePath: string | null,
): HTMLElement | null {
  if (!panel || !filePath) {
    return null;
  }
  const directories = [...panel.querySelectorAll<HTMLElement>('[data-directory-path]')];
  const parts = filePath.split('/');
  for (let end = parts.length - 1; end > 0; end -= 1) {
    const path = parts.slice(0, end).join('/');
    const row = directories.find((candidate) => candidate.dataset.directoryPath === path);
    if (row) {
      return row;
    }
  }
  return null;
}

function DirectoryNode(props: {
  browser: WorkspaceBrowserPort | undefined;
  workspaceId: string;
  path: string;
  name: string;
  depth: number;
  query: string;
  refreshKey: number;
  initiallyOpen?: boolean;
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
          setError(messageOf(cause));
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
                  <Check className={styles.selectionMark} size={14} weight="bold" aria-hidden />
                ) : null}
              </Button>
            ),
          )}
          {loading ? <p className={styles.feedback}>正在读取目录…</p> : null}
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

export default function WorkspaceFileBrowser(props: {
  browser: WorkspaceBrowserPort | undefined;
  workspaceId: string;
  onClose: () => void;
  onRevealWorkspace?: (() => void) | undefined;
  embedded?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const onClose = useRef(props.onClose);
  const opener = useRef<HTMLElement | null>(null);
  const selectedRow = useRef<HTMLElement | null>(null);
  onClose.current = props.onClose;
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const request = useRef(0);
  const lastRevision = useRef<string | null>(null);
  const previewAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const token = preview?.mediaPreviewToken;
    const browser = props.browser;
    return () => {
      if (token !== undefined) {
        void browser?.release?.(token)?.catch(() => undefined);
      }
    };
  }, [preview?.mediaPreviewToken, props.browser]);

  function closeBrowser() {
    onClose.current();
    opener.current?.focus();
  }

  useEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    if (props.embedded) {
      return () => {
        request.current += 1;
        previewAbort.current?.abort();
      };
    }
    panel.current?.querySelector<HTMLButtonElement>('[data-close-browser]')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose.current();
        opener.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      request.current += 1;
      previewAbort.current?.abort();
    };
  }, [props.embedded]);

  const loadPreview = useCallback(
    async (entry: Pick<Entry, 'path' | 'name'>, initial: boolean) => {
      if (!props.browser) {
        return;
      }
      const current = ++request.current;
      previewAbort.current?.abort();
      const controller = new AbortController();
      previewAbort.current = controller;
      if (initial) {
        lastRevision.current = null;
        setSelected(entry.path);
        setPreview(null);
        setPreviewError(null);
        setLoadingPreview(true);
      }
      try {
        const payload = await props.browser.read(props.workspaceId, entry.path, controller.signal);
        if (current === request.current) {
          lastRevision.current = payload.revision ?? null;
          setPreview({ ...payload, id: entry.path, name: entry.name });
          setPreviewError(null);
        } else if (payload.mediaPreviewToken !== undefined) {
          void props.browser.release?.(payload.mediaPreviewToken)?.catch(() => undefined);
        }
      } catch (cause) {
        if (current === request.current) {
          lastRevision.current = null;
          setPreview(null);
          setPreviewError(messageOf(cause));
        }
      } finally {
        if (current === request.current && initial) {
          setLoadingPreview(false);
        }
      }
    },
    [props.browser, props.workspaceId],
  );

  function select(entry: Entry, element?: HTMLElement) {
    if (element) {
      selectedRow.current = element;
    }
    void loadPreview(entry, true);
  }

  useEffect(() => {
    const browser = props.browser;
    if (!selected || !browser || loadingPreview) {
      return undefined;
    }
    let disposed = false;
    let checking = false;
    let unsupported = false;
    const check = async () => {
      if (disposed || checking || unsupported || document.visibilityState === 'hidden') {
        return;
      }
      checking = true;
      const generation = request.current;
      try {
        const revision = await browser.revision(props.workspaceId, selected);
        if (disposed || generation !== request.current) {
          return;
        }
        if (revision === null) {
          unsupported = true;
          window.clearInterval(timer);
          return;
        }
        if (revision !== lastRevision.current) {
          await loadPreview(
            { path: selected, name: selected.split('/').at(-1) ?? selected },
            false,
          );
        }
      } catch (cause) {
        if (!disposed && generation === request.current) {
          request.current += 1;
          lastRevision.current = null;
          setPreview(null);
          setPreviewError(messageOf(cause));
        }
      } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(() => void check(), 1_500);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void check();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [selected, props.browser, props.workspaceId, loadingPreview, loadPreview]);

  function clearPreview() {
    request.current += 1;
    previewAbort.current?.abort();
    lastRevision.current = null;
    setSelected(null);
    setPreview(null);
    setPreviewError(null);
    setLoadingPreview(false);
    const focusTarget = selectedRow.current?.isConnected
      ? selectedRow.current
      : (closestVisibleDirectory(panel.current, selected) ??
        panel.current?.querySelector<HTMLElement>('[role="treeitem"]') ??
        panel.current?.querySelector<HTMLButtonElement>('[data-close-browser]'));
    focusTarget?.focus();
    selectedRow.current = null;
  }

  let placeholder: ReactNode = '选择文件以预览';
  if (loadingPreview) {
    placeholder = (
      <>
        <ArrowClockwise size={20} />
        正在读取文件…
      </>
    );
  } else if (previewError) {
    placeholder = (
      <>
        <p role="alert">{previewError}</p>
        <Button
          type="text"
          htmlType="button"
          onClick={() => {
            if (selected) {
              void loadPreview(
                {
                  path: selected,
                  name: selected.split('/').at(-1) ?? selected,
                },
                true,
              );
            }
          }}
        >
          重试
        </Button>
      </>
    );
  }

  return (
    <div
      ref={panel}
      className={styles.panel}
      role="region"
      aria-label="工作区文件"
      data-has-preview={selected !== null}
    >
      <header className={styles.header}>
        <div>
          <Folder size={19} />
          <strong>文件</strong>
          <span className={styles.readonly}>只读</span>
        </div>
        <div className={styles.actions}>
          <Button
            type="text"
            htmlType="button"
            aria-label="刷新目录"
            title="刷新目录"
            onClick={() => setRefreshKey((value) => value + 1)}
          >
            <ArrowClockwise size={17} />
          </Button>
          {props.onRevealWorkspace ? (
            <Button
              type="text"
              htmlType="button"
              className={styles.revealAction ?? ''}
              aria-label="打开文件夹"
              title="打开文件夹"
              onClick={props.onRevealWorkspace}
            >
              <FolderOpen size={17} />
              <span>打开文件夹</span>
            </Button>
          ) : null}
          {props.embedded ? null : (
            <Button
              data-close-browser
              type="text"
              htmlType="button"
              aria-label="关闭文件浏览器"
              onClick={closeBrowser}
            >
              <X size={18} />
            </Button>
          )}
        </div>
      </header>
      <div className={styles.content}>
        <section className={styles.tree} aria-label="工作区目录">
          <label className={styles.search}>
            <MagnifyingGlass size={16} />
            <input
              type="search"
              value={query}
              aria-label="筛选工作区文件"
              placeholder="搜索文件"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div role="tree" aria-label="工作区目录树">
            <DirectoryNode
              browser={props.browser}
              workspaceId={props.workspaceId}
              path=""
              name="工作区"
              depth={0}
              query={query}
              refreshKey={refreshKey}
              initiallyOpen
              selected={selected}
              onSelect={(entry, element) => void select(entry, element)}
            />
          </div>
          {!props.browser ? (
            <p className={styles.feedback}>与后台服务的连接已断开，请稍后重试。</p>
          ) : null}
        </section>
        <section className={styles.preview} aria-label="文件预览">
          <div className={styles.previewContent}>
            {preview ? (
              <FilePreviewPane item={preview} onClose={clearPreview} />
            ) : (
              <div className={styles.placeholder}>{placeholder}</div>
            )}
          </div>
        </section>
      </div>
      <footer className={styles.statusBar}>
        <span>{selected === null ? '未选择文件' : selected}</span>
        <span>{preview?.mediaType ?? '只读'}</span>
      </footer>
    </div>
  );
}
