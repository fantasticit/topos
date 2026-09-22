import {
  ArrowClockwise,
  ArrowLeft,
  CaretDown,
  CaretRight,
  File,
  Folder,
  LinkSimple,
  X,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from 'antd';

import type { HostBridge } from '@/platform/host/host-bridge.js';
import { PreviewOverlay } from '@/features/library/ui/LibraryOverlays.js';
import type { RetrievedPayload } from '@/features/library/model/library-preview.js';
import styles from './workspace-file-browser.module.css';

interface Entry {
  readonly name: string;
  readonly path: string;
  readonly kind: 'directory' | 'file' | 'link' | 'other';
}

interface Listing {
  readonly entries: readonly Entry[];
  readonly nextOffset: number | null;
}

type Preview = RetrievedPayload & { id: string; name: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '读取失败，请重试。';
}

function DirectoryNode(props: {
  bridge: HostBridge | undefined;
  workspaceId: string;
  path: string;
  name: string;
  depth: number;
  initiallyOpen?: boolean;
  selected: string | null;
  onSelect: (entry: Entry) => void;
}) {
  const [expanded, setExpanded] = useState(props.initiallyOpen ?? false);
  const [entries, setEntries] = useState<readonly Entry[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(
    async (offset: number) => {
      if (!props.bridge) {
        return;
      }
      const current = ++request.current;
      setLoading(true);
      setError(null);
      try {
        const result = (await props.bridge.call('workspace.browser.list', {
          workspaceId: props.workspaceId,
          path: props.path,
          offset,
        })) as Listing;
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
    [props.bridge, props.workspaceId, props.path],
  );

  useEffect(() => {
    if (expanded && nextOffset === 0 && entries.length === 0) {
      void load(0);
    }
    return () => {
      request.current += 1;
    };
  }, [expanded, load, nextOffset, entries.length]);

  return (
    <div>
      {props.path === '' ? null : (
        <Button
          type="text"
          htmlType="button"
          role="treeitem"
          aria-expanded={expanded}
          className={styles.treeRow ?? ''}
          style={{ paddingInlineStart: 12 + props.depth * 18 }}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? <CaretDown size={14} /> : <CaretRight size={14} />}
          <Folder size={17} />
          <span title={props.name}>{props.name}</span>
        </Button>
      )}
      {expanded ? (
        <div role="group">
          {entries.map((entry) =>
            entry.kind === 'directory' ? (
              <DirectoryNode
                key={entry.path}
                bridge={props.bridge}
                workspaceId={props.workspaceId}
                path={entry.path}
                name={entry.name}
                depth={props.depth + 1}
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
                style={{ paddingInlineStart: 30 + props.depth * 18 }}
                disabled={entry.kind !== 'file'}
                title={entry.kind === 'link' ? '符号链接不可预览' : entry.name}
                onClick={() => props.onSelect(entry)}
              >
                {entry.kind === 'link' ? <LinkSimple size={17} /> : <File size={17} />}
                <span>{entry.name}</span>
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
  bridge: HostBridge | undefined;
  workspaceId: string;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const request = useRef(0);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('[data-close-browser]')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose.current();
      }
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !panel.current?.contains(target) &&
        !(target instanceof Element && target.closest('[aria-label="浏览工作区文件"]'))
      ) {
        onClose.current();
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      opener?.focus();
      request.current += 1;
    };
  }, []);

  async function select(entry: Entry) {
    if (!props.bridge) {
      return;
    }
    const current = ++request.current;
    setSelected(entry.path);
    setPreview(null);
    setPreviewError(null);
    setLoadingPreview(true);
    try {
      const payload = (await props.bridge.call('workspace.browser.read', {
        workspaceId: props.workspaceId,
        path: entry.path,
      })) as RetrievedPayload;
      if (current === request.current) {
        setPreview({ ...payload, id: entry.path, name: entry.name });
      }
    } catch (cause) {
      if (current === request.current) {
        setPreviewError(messageOf(cause));
      }
    } finally {
      if (current === request.current) {
        setLoadingPreview(false);
      }
    }
  }

  function backToTree() {
    request.current += 1;
    setSelected(null);
    setPreview(null);
    setPreviewError(null);
    setLoadingPreview(false);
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
              void select({
                path: selected,
                name: selected.split('/').at(-1) ?? selected,
                kind: 'file',
              });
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
      role="dialog"
      aria-modal="false"
      aria-label="工作区文件"
      data-has-preview={selected !== null}
    >
      <header className={styles.header}>
        {selected === null ? null : (
          <Button
            className={styles.backButton ?? ''}
            type="text"
            htmlType="button"
            aria-label="返回文件列表"
            onClick={backToTree}
          >
            <ArrowLeft size={18} />
          </Button>
        )}
        <div>
          <Folder size={19} />
          <strong>工作区文件</strong>
          <span className={styles.readonly}>只读</span>
        </div>
        <Button
          data-close-browser
          type="text"
          htmlType="button"
          aria-label="关闭文件浏览器"
          onClick={props.onClose}
        >
          <X size={18} />
        </Button>
      </header>
      <div className={styles.content}>
        <section className={styles.tree} aria-label="工作区目录">
          <div role="tree" aria-label="工作区目录树">
            <DirectoryNode
              bridge={props.bridge}
              workspaceId={props.workspaceId}
              path=""
              name="工作区"
              depth={0}
              initiallyOpen
              selected={selected}
              onSelect={(entry) => void select(entry)}
            />
          </div>
          {!props.bridge ? (
            <p className={styles.feedback}>与后台服务的连接已断开，请稍后重试。</p>
          ) : null}
        </section>
        <section className={styles.preview} aria-label="文件预览">
          {preview ? (
            <PreviewOverlay item={preview} onClose={backToTree} />
          ) : (
            <div className={styles.placeholder}>{placeholder}</div>
          )}
        </section>
      </div>
    </div>
  );
}
