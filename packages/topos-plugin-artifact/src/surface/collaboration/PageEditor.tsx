import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input } from 'antd';

import { createDatabaseMessageBridge } from './database-bridge.js';
import { sandboxPageOf } from './sandbox-page.js';
import styles from './collaboration-workspace.module.css';
import {
  SharingPane,
  messageOf,
  type Client,
  type Comment,
  type Member,
  type Page,
} from './CollaborationPanels.js';
import { CommentsPane } from './CommentsPane.js';
import { CommentOverlay } from './CommentOverlay.js';
import { PresenceList } from './PresenceList.js';
import { usePageCommentSelection } from './use-page-comment-selection.js';

function pageStatus(page: Page, draft: string, online: number, editing: number): string {
  const unsaved = draft !== page.files['index.html'] ? ' · 有未保存修改' : '';
  const presence = online > 0 ? ` · 在线 ${online}` : '';
  const cursors = editing > 0 ? ` · ${editing} 人正在编辑` : '';
  return `版本 ${page.version}${unsaved}${presence}${cursors}`;
}

export function PageEditor(props: {
  readonly client: Client;
  readonly page: Page;
  readonly comments: readonly Comment[];
  readonly members: readonly Member[];
  readonly publishedVersion: number | null;
  readonly onPublished: (version: number) => void;
  readonly onPage: (page: Page) => void;
  readonly onComments: () => void;
  readonly onMembers: () => void;
  readonly onBack: () => void;
}) {
  const { client, page, onPage, onComments, onMembers, onPublished } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const [nonce] = useState(() => crypto.randomUUID());
  const cspNonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce;
  const [draft, setDraft] = useState(page.files['index.html'] ?? '');
  const [mode, setMode] = useState<'preview' | 'source' | 'published'>('preview');
  const [publishedPage, setPublishedPage] = useState<Page | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const pageRef = useRef(page);
  pageRef.current = page;
  const latestVersionRef = useRef(page.version);
  latestVersionRef.current = Math.max(latestVersionRef.current, page.version);
  const preview = useMemo(
    () =>
      sandboxPageOf(
        mode === 'published' ? (publishedPage?.files['index.html'] ?? '') : draft,
        nonce,
        window.origin, // 外层插件 iframe 为不透明源，location.origin 不是实际消息源。
        mode === 'published' ? publishedPage?.files : page.files,
        cspNonce,
      ),
    [draft, mode, nonce, cspNonce, page.files, publishedPage],
  );
  const [panel, setPanel] = useState<'share' | 'comments' | null>(null);
  const [commentMode, setCommentMode] = useState(false);
  const [focusComment, setFocusComment] = useState(0);
  const [pendingLocate, setPendingLocate] = useState<string | null>(null);
  const { selection, hover, located, sync, clear, locate } = usePageCommentSelection(
    frame,
    nonce,
    page.files['index.html'] ?? '',
    commentMode && mode === 'preview',
  );
  useEffect(() => {
    clear();
  }, [page.id, page.version, clear]);
  useEffect(() => {
    if (pendingLocate !== null && panel === null) {
      locate(pendingLocate);
      setPendingLocate(null);
    }
  }, [pendingLocate, panel, locate]);
  const [status, setStatus] = useState('');
  const [conflict, setConflict] = useState(false);
  const [remote, setRemote] = useState<Page | null>(null);
  const [saving, setSaving] = useState(false);
  const [onlineIds, setOnlineIds] = useState<readonly string[]>([]);
  const [remoteCursors, setRemoteCursors] = useState<
    Readonly<Record<string, { offset: number; endOffset: number }>>
  >({});
  useEffect(() => {
    const contentWindow = frame.current?.contentWindow;
    if (contentWindow === undefined || contentWindow === null) {
      return;
    }
    const handle = createDatabaseMessageBridge({
      contentWindow,
      nonce,
      pageId: page.id,
      client: client,
    });
    const listener = (event: MessageEvent): void => {
      void handle(event);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [client, page.id, nonce]);
  useEffect(() => {
    void client
      .callControl('collab.watch', { pageId: page.id })
      .catch((cause: unknown) => setStatus(messageOf(cause)));
    return () => {
      void client.callControl('collab.unwatch', { pageId: page.id }).catch(() => undefined);
    };
  }, [client, page.id]);
  useEffect(() => {
    const refreshTables = (): void => {
      void client
        .callControl('collab.table.list', { pageId: page.id })
        .then((value) => {
          const tableIds = (value as Array<{ id: string }>).map((table) => table.id);
          frame.current?.contentWindow?.postMessage(
            { channel: 'topos-page-database', nonce, type: 'tables-updated', tableIds },
            '*',
          );
        })
        .catch((cause: unknown) => setStatus(messageOf(cause)));
    };
    const refreshRemote = (): void => {
      void client
        .callControl('collab.page', { pageId: page.id })
        .then((value) => {
          const current = value as Page;
          if (current.role !== pageRef.current.role) {
            onPage({ ...pageRef.current, role: current.role });
          }
          if (current.version <= latestVersionRef.current) {
            return;
          }
          latestVersionRef.current = current.version;
          if (draftRef.current !== pageRef.current.files['index.html']) {
            setRemote(current);
            setConflict(true);
            setStatus('页面已有新版本；本地草稿已保留。');
            return;
          }
          onPage(current);
          setDraft(current.files['index.html'] ?? '');
        })
        .catch((cause: unknown) => setStatus(messageOf(cause)));
    };
    const unsubscribe = client.subscribe?.(
      'artifact.collab.changed',
      (message) => {
        const payload = message.payload as Record<string, unknown>;
        if (payload.pageId !== page.id) {
          return;
        }
        if (payload.type === 'version' || payload.type === 'resync') {
          refreshRemote();
          onComments();
          if (payload.type === 'resync') {
            refreshTables();
          }
        } else if (payload.type === 'comment') {
          onComments();
        } else if (payload.type === 'membership') {
          onMembers();
          refreshRemote();
        } else if (payload.type === 'publication' && typeof payload.version === 'number') {
          onPublished(payload.version);
        } else if (payload.type === 'tables-updated' && Array.isArray(payload.tableIds)) {
          frame.current?.contentWindow?.postMessage(
            {
              channel: 'topos-page-database',
              nonce,
              type: 'tables-updated',
              tableIds: payload.tableIds,
            },
            '*',
          );
        } else if (payload.type === 'ready' && Array.isArray(payload.members)) {
          setOnlineIds(payload.members.filter((id): id is string => typeof id === 'string'));
        } else if (payload.type === 'joined' && typeof payload.userId === 'string') {
          setOnlineIds((before) => [...new Set([...before, payload.userId as string])]);
        } else if (payload.type === 'left' && typeof payload.userId === 'string') {
          setOnlineIds((before) => before.filter((id) => id !== payload.userId));
          setRemoteCursors((before) =>
            Object.fromEntries(Object.entries(before).filter(([id]) => id !== payload.userId)),
          );
        } else if (
          payload.type === 'cursor' &&
          typeof payload.userId === 'string' &&
          typeof payload.offset === 'number'
        ) {
          setRemoteCursors((before) => ({
            ...before,
            [payload.userId as string]: {
              offset: payload.offset as number,
              endOffset:
                typeof payload.endOffset === 'number'
                  ? payload.endOffset
                  : (payload.offset as number),
            },
          }));
        } else if (payload.type === 'disconnected') {
          setOnlineIds([]);
          setRemoteCursors({});
          setStatus('实时连接已断开，正在尝试重新连接。');
        } else if (payload.type === 'access-revoked') {
          setStatus('您已无权访问此页面。请返回页面列表。');
        }
      },
      () => {
        refreshRemote();
        onComments();
        refreshTables();
      },
    );
    return unsubscribe;
  }, [client, page.id, onPage, onComments, onMembers, onPublished, nonce]);
  const reload = () => {
    void client
      .callControl('collab.page', { pageId: page.id })
      .then((page) => {
        onPage(page as Page);
        setDraft((page as Page).files['index.html'] ?? '');
        setConflict(false);
        setRemote(null);
        clear();
        setStatus('已载入当前版本。');
      })
      .catch((cause: unknown) => setStatus(messageOf(cause)));
  };
  const save = () => {
    const submitted = draft;
    setSaving(true);
    void client
      .callControl('collab.commit', {
        pageId: page.id,
        baseVersion: page.version,
        operationId: crypto.randomUUID(),
        changes: { 'index.html': submitted },
      })
      .then((committed) => {
        const current = committed as Page;
        const newerRemote = latestVersionRef.current > current.version;
        latestVersionRef.current = Math.max(latestVersionRef.current, current.version);
        onPage({ ...current, role: page.role });
        setDraft((latest) => (latest === submitted ? (current.files['index.html'] ?? '') : latest));
        if (newerRemote) {
          setConflict(true);
          setStatus('页面已有新版本；本地草稿已保留。');
          return;
        }
        setConflict(false);
        setStatus(
          draftRef.current === submitted ? '修改已保存。' : '已保存提交内容；后续草稿尚未保存。',
        );
      })
      .catch((cause: unknown) => {
        setStatus(messageOf(cause));
        void client
          .callControl('collab.page', { pageId: page.id })
          .then((value) => {
            const current = value as Page;
            if (current.version > latestVersionRef.current) {
              latestVersionRef.current = current.version;
              setRemote(current);
              setConflict(true);
            }
          })
          .catch(() => undefined);
      })
      .finally(() => setSaving(false));
  };
  return (
    <div className={styles.editor}>
      <header className={styles.editorHead}>
        <Button onClick={props.onBack}>返回页面列表</Button>
        <div>
          <h2>{page.title}</h2>
          <span>
            {pageStatus(page, draft, onlineIds.length, Object.keys(remoteCursors).length)}
          </span>
        </div>
        <Button
          id="collab-comment-toggle"
          type={commentMode ? 'primary' : 'default'}
          aria-label={commentMode ? '退出评论模式' : '评论'}
          onClick={() => {
            if (commentMode) {
              setCommentMode(false);
              setPanel(null);
              clear();
            } else {
              if (draft !== page.files['index.html']) {
                setCommentMode(false);
                setPanel('comments');
                setStatus('请先保存页面修改，再选择页面区域评论。');
                return;
              }
              setMode('preview');
              setCommentMode(true);
              setPanel('comments');
              setStatus('');
              setFocusComment((value) => value + 1);
            }
          }}
        >
          {commentMode ? '退出评论模式' : '评论'}
        </Button>
        <Button
          onClick={() => {
            setCommentMode(false);
            clear();
            setPanel('share');
          }}
        >
          共享
        </Button>
        {props.publishedVersion === null ? null : (
          <Button
            onClick={() => {
              if (mode === 'published') {
                setMode('preview');
                return;
              }
              void client
                .callControl('collab.published', { pageId: page.id })
                .then((value) => {
                  setPublishedPage(value as Page);
                  setMode('published');
                  setCommentMode(false);
                  setPanel(null);
                  clear();
                })
                .catch((cause: unknown) => setStatus(messageOf(cause)));
            }}
          >
            {mode === 'published' ? '返回当前版本' : `查看已发布版本 ${props.publishedVersion}`}
          </Button>
        )}
        {page.role === 'reader' ? null : (
          <Button
            onClick={() => {
              setMode(mode === 'preview' ? 'source' : 'preview');
              setCommentMode(false);
              if (panel === 'comments') {
                setPanel(null);
              }
              clear();
            }}
          >
            {mode === 'preview' ? '编辑 HTML' : '预览页面'}
          </Button>
        )}
        {page.role === 'owner' ? (
          <Button
            disabled={
              saving ||
              conflict ||
              draft !== page.files['index.html'] ||
              props.publishedVersion === page.version
            }
            onClick={() => {
              void client
                .callControl('collab.publish', { pageId: page.id, baseVersion: page.version })
                .then(() => {
                  onPublished(page.version);
                  setStatus(`已发布版本 ${page.version}。`);
                })
                .catch((cause: unknown) => setStatus(messageOf(cause)));
            }}
          >
            发布当前版本
          </Button>
        ) : null}
        {page.role === 'reader' ? null : (
          <Button
            type="primary"
            onClick={save}
            disabled={saving || conflict || draft === page.files['index.html']}
          >
            保存修改
          </Button>
        )}
      </header>
      {status === '' ? null : (
        <Alert role="status" className={styles.status ?? ''} type="info" title={status} />
      )}
      {conflict ? (
        <div role="alert" className={styles.conflict}>
          <strong>页面已有新版本</strong>
          <p>您的草稿已保留。请对照最新内容手动合并。</p>
          {remote === null ? null : (
            <div className={styles.conflictVersions}>
              <label>
                您的草稿
                <Input.TextArea readOnly value={draft} />
              </label>
              <label>
                最新版本 {remote.version}
                <Input.TextArea readOnly value={remote.files['index.html'] ?? ''} />
              </label>
              <Button
                onClick={() => {
                  onPage(remote);
                  setConflict(false);
                  setStatus('已采用最新版本作为基线；请检查并保存合并后的草稿。');
                }}
              >
                以最新版本为基线继续编辑
              </Button>
            </div>
          )}
          <Button onClick={reload}>重新载入当前版本</Button>
        </div>
      ) : null}
      <div className={styles.editorBody}>
        <div className={styles.canvas}>
          <PresenceList cursors={remoteCursors} members={props.members} draft={draft} />
          <div className={styles.previewStage} hidden={mode === 'source'}>
            <iframe
              ref={frame}
              title="页面预览"
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={preview}
              onLoad={sync}
            />
            <CommentOverlay
              selection={selection}
              hover={hover}
              located={located}
              enabled={commentMode}
              frameWidth={frame.current?.clientWidth ?? 0}
              frameHeight={frame.current?.clientHeight ?? 0}
              onCreate={() => {
                setPanel('comments');
                setFocusComment((value) => value + 1);
              }}
            />
          </div>
          {page.role === 'reader' || mode !== 'source' ? null : (
            <label>
              页面 HTML
              <Input.TextArea
                aria-label="页面 HTML"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onSelect={(event) => {
                  void client
                    .callControl('collab.cursor', {
                      pageId: page.id,
                      nodeId: 'document',
                      offset: event.currentTarget.selectionStart,
                      endOffset: event.currentTarget.selectionEnd,
                    })
                    .catch(() => undefined);
                }}
              />
            </label>
          )}
        </div>
        {panel === 'share' ? (
          <SharingPane
            client={client}
            page={page}
            members={props.members}
            onMembers={props.onMembers}
            onClose={() => setPanel(null)}
          />
        ) : null}
        {panel === 'comments' ? (
          <CommentsPane
            client={client}
            page={page}
            comments={props.comments}
            members={props.members}
            selection={selection}
            focusKey={focusComment}
            onUpdate={onComments}
            onClose={() => {
              setPanel(null);
              setCommentMode(false);
              clear();
              document.getElementById('collab-comment-toggle')?.focus();
            }}
            onLocate={(nodeId) => {
              if (window.matchMedia('(max-width: 700px)').matches) {
                setPanel(null);
                setPendingLocate(nodeId);
              } else {
                locate(nodeId);
              }
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
