import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import {
  RotateCw as ArrowClockwise,
  Folder,
  FolderOpen,
  Search as MagnifyingGlass,
  TriangleAlert as Warning,
  X,
} from '@topos/ui/icons.js';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@topos/ui/controls.js';

import { FilePreviewPane, type RetrievedPayload } from '@/features/file-preview/index.js';
import type {
  WorkspaceBrowserEntry as Entry,
  WorkspaceBrowserPort,
  WorkspaceFileOpenRequest,
} from '@/features/workspaces/model/workspace-browser.js';
import { DirectoryNode } from './WorkspaceDirectoryNode.js';
import { previewFailureOf, type PreviewFailure } from './workspace-preview-failure.js';
import styles from './workspace-file-browser.module.css';

type Preview = RetrievedPayload & { id: string; name: string; mediaPreviewToken?: string };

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

export default function WorkspaceFileBrowser(props: {
  browser: WorkspaceBrowserPort | undefined;
  workspaceId: string;
  onClose: () => void;
  onRevealWorkspace?: (() => void) | undefined;
  embedded?: boolean;
  /** 「打开并预览这个路径」：正文里的文件链接经文件栏递进来，序号变了就再开一次。 */
  request?: WorkspaceFileOpenRequest | undefined;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLElement>(null);
  const previewRegion = useRef<HTMLElement>(null);
  const onClose = useRef(props.onClose);
  const opener = useRef<HTMLElement | null>(null);
  const selectedRow = useRef<HTMLElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const previewAction = useRef<HTMLElement | null>(null);
  const restorePreviewAction = useRef(false);
  onClose.current = props.onClose;
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<PreviewFailure | null>(null);
  const [reveal, setReveal] = useState<string | null>(null);
  const handledRequest = useRef<number | null>(null);
  const [query, setQuery] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const request = useRef(0);
  const lastRevision = useRef<string | null>(null);
  const previewAbort = useRef<AbortController | null>(null);

  const bindPreviewAction = useCallback((button: HTMLElement | null) => {
    if (button === null) {
      restorePreviewAction.current = previewAction.current === document.activeElement;
    } else if (restorePreviewAction.current) {
      button.focus({ preventScroll: true });
      restorePreviewAction.current = false;
    }
    previewAction.current = button;
  }, []);

  useEffect(() => {
    const token = preview?.mediaPreviewToken;
    return token === undefined
      ? undefined
      : () => void props.browser?.release?.(token)?.catch(() => undefined);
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
          setPreviewError(previewFailureOf(cause, entry.path));
        }
      } finally {
        if (current === request.current && initial) {
          setLoadingPreview(false);
        }
      }
    },
    [props.browser, props.workspaceId],
  );

  /*
   * 正文里的文件链接（design.md D4）：与点目录行走同一个 `loadPreview`——同一读取入口、同一预览、
   * 同一套版本轮询与错误重试。每个序号只处理一次。
   */
  useEffect(() => {
    const wanted = props.request;
    if (wanted === undefined || handledRequest.current === wanted.seq) {
      return;
    }
    handledRequest.current = wanted.seq;
    setReveal(wanted.path);
    void loadPreview(
      { path: wanted.path, name: wanted.path.split('/').at(-1) ?? wanted.path },
      true,
    );
  }, [props.request, loadPreview]);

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
          setPreviewError(previewFailureOf(cause, selected));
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
    returnFocus.current = focusTarget ?? null;
    selectedRow.current = null;
  }

  useLayoutEffect(() => {
    if (selected !== null) {
      if (tree.current !== null && getComputedStyle(tree.current).display === 'none') {
        previewRegion.current?.focus();
      }
      return;
    }
    returnFocus.current?.focus();
    returnFocus.current = null;
    restorePreviewAction.current = false;
  }, [selected]);

  let placeholder: ReactNode = '选择文件以预览';
  if (loadingPreview) {
    placeholder = <WaitSkeleton label="正在读取文件" />;
  } else if (previewError) {
    placeholder = (
      <>
        {previewError.why === undefined ? (
          <p role="alert">{previewError.what}</p>
        ) : (
          <div className={styles.failure} role="alert">
            <Warning size={22} aria-hidden />
            <strong>{previewError.what}</strong>
            <p>{previewError.why}</p>
            <p>{previewError.next}</p>
          </div>
        )}
        <Button
          type="text"
          htmlType="button"
          onClick={() => {
            if (selected) {
              previewAction.current?.focus({ preventScroll: true });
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
        <section ref={tree} className={styles.tree} aria-label="工作区目录">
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
              reveal={reveal}
              selected={selected}
              onSelect={(entry, element) => void select(entry, element)}
            />
          </div>
          {!props.browser ? (
            <p className={styles.feedback}>与后台服务的连接已断开，请稍后重试。</p>
          ) : null}
        </section>
        <section ref={previewRegion} className={styles.preview} tabIndex={-1} aria-label="文件预览">
          <div className={styles.previewContent}>
            {selected !== null && preview === null ? (
              <BackButton
                ref={bindPreviewAction}
                className={styles.returnFileList ?? ''}
                data-close-preview
                onClick={clearPreview}
              >
                返回文件列表
              </BackButton>
            ) : null}
            {preview ? (
              <FilePreviewPane
                item={preview}
                closeLabel="返回文件列表"
                closeRef={bindPreviewAction}
                onClose={clearPreview}
              />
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
