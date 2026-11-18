import { ArrowsClockwise, WarningCircle } from '@phosphor-icons/react';
import { Segmented } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ItemKind } from '../reader.js';
import type { Repository, RepositoryClient } from './client.js';
import { IconButton, Pagination, RepositoryMenu, SyncStatus } from './controls.js';
import { ItemDetail } from './item-detail.js';
import { capturePosition, RepositoryItems, type ListPosition } from './repository-items.js';
import { messageOf, useDelayedPending, useRepositoryList } from './use-repository-list.js';

const OPTIONS = [
  { label: 'Issues', value: 'issues' },
  { label: 'PR', value: 'pulls' },
] as const;
const initialPages = { issues: 1, pulls: 1 };

export function RepositoryPane({ connection }: { readonly connection: Promise<RepositoryClient> }) {
  const [client, setClient] = useState<RepositoryClient>();
  const [repository, setRepository] = useState<Repository>();
  const [initialError, setInitialError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<ItemKind>('issues');
  const [pages, setPages] = useState(initialPages);
  const [selected, setSelected] = useState<number>();
  const [returnFocus, setReturnFocus] = useState<number>();
  const positions = useRef(new Map<string, ListPosition>());
  const listRef = useRef<HTMLDivElement>(null);
  const page = pages[kind];
  const repo = repository?.selected;
  const project = repository?.root ?? null;
  const query = useMemo(
    () => (repo && project !== null ? { repo, project, kind, page } : null),
    [repo, project, kind, page],
  );
  const { view, reload, reset } = useRepositoryList(client, query);
  const loading = useDelayedPending(
    initialError === undefined &&
      (repository === undefined || (query !== null && view.status === 'loading' && !view.data)),
  );
  const viewKey = view.key;
  const clearFocus = useCallback(() => setReturnFocus(undefined), []);

  useEffect(() => {
    let active = true;
    void connection
      .then(async (connected) => {
        if (active) {
          setClient(connected);
        }
        const resolved = await connected.repository();
        if (active) {
          setRepository(resolved);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setInitialError(messageOf(error));
        }
      });
    return () => {
      active = false;
    };
  }, [connection]);

  function savePosition() {
    if (listRef.current !== null) {
      const saved = positions.current;
      saved.delete(viewKey);
      saved.set(viewKey, capturePosition(listRef.current));
      const oldest = saved.keys().next().value;
      if (saved.size > 24 && oldest !== undefined) {
        saved.delete(oldest);
      }
    }
    setReturnFocus(undefined);
  }

  async function chooseRepository(remote?: string) {
    if (client === undefined || busy) {
      return;
    }
    setNotice(undefined);
    setBusy(true);
    try {
      const directory = remote === undefined ? await client.pick() : project;
      if (directory === null) {
        return;
      }
      const next = await client.repository(
        remote === undefined ? { project: directory } : { project: directory, repo: remote },
      );
      if (next.root !== project || next.selected !== repo) {
        reset();
      }
      setRepository(next);
      setInitialError(undefined);
      setReturnFocus(undefined);
      setPages(initialPages);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  function retry() {
    if (client !== undefined && initialError !== undefined) {
      setInitialError(undefined);
      void client
        .repository()
        .then(setRepository)
        .catch((error: unknown) => setInitialError(messageOf(error)));
      return;
    }
    reload();
  }

  if (selected !== undefined && client !== undefined && query !== null) {
    return (
      <ItemDetail
        client={client}
        query={query}
        selected={selected}
        back={() => {
          setReturnFocus(selected);
          setSelected(undefined);
        }}
      />
    );
  }

  const label = kind === 'issues' ? 'Issue' : 'PR';
  const error = initialError ?? view.error;
  return (
    <section className="list-panel" aria-label="GitHub 仓库">
      <header className="repository-top">
        <RepositoryMenu
          repository={repository}
          busy={busy || client === undefined}
          select={(remote) => void chooseRepository(remote)}
        />
        <IconButton
          label="刷新列表"
          icon={<ArrowsClockwise size={16} />}
          disabled={query === null || busy}
          onClick={reload}
        />
      </header>
      <div className="list-tools">
        <Segmented<ItemKind>
          aria-label="列表类型"
          disabled={busy}
          options={OPTIONS.map((option) => ({ ...option }))}
          value={kind}
          onChange={(next) => {
            savePosition();
            setKind(next);
          }}
        />
        {loading && <SyncStatus>正在读取 {label}…</SyncStatus>}
      </div>
      {view.data?.items.length ? (
        <RepositoryItems
          key={viewKey}
          kind={kind}
          items={view.data.items}
          listRef={listRef}
          position={positions.current.get(viewKey)}
          focus={returnFocus}
          onFocusRestored={clearFocus}
          open={(number) => {
            savePosition();
            setSelected(number);
          }}
        />
      ) : (
        <div className="item-scroll">
          {error !== undefined && view.data === undefined && (
            <ListFailure
              label={label}
              error={error}
              retry={retry}
              client={client}
              notify={setNotice}
            />
          )}
          {error === undefined && repository !== undefined && query === null && (
            <div className="list-state">
              <strong>未关联 GitHub 仓库</strong>
              <p>从页头选择包含 GitHub 远端的本地目录。</p>
            </div>
          )}
          {view.data !== undefined && <div className="list-state">此页没有 {label}</div>}
        </div>
      )}
      <footer className="list-footer">
        <div className="feedback">
          {notice ? <span role="alert">{notice}</span> : null}
          {!notice && view.status === 'updating' ? <SyncStatus>正在更新</SyncStatus> : null}
          {!notice && view.status === 'error' && view.data !== undefined ? (
            <>
              <SyncStatus failed>更新失败</SyncStatus>
              <Button type="text" size="small" onClick={reload}>
                重试
              </Button>
            </>
          ) : null}
        </div>
        {(view.data !== undefined || page > 1) && (
          <Pagination
            page={page}
            more={view.data?.more === true}
            move={(next) => {
              savePosition();
              setPages({ ...pages, [kind]: next });
            }}
          />
        )}
      </footer>
    </section>
  );
}

function ListFailure(props: {
  readonly label: string;
  readonly error: string;
  readonly retry: () => void;
  readonly client: RepositoryClient | undefined;
  readonly notify: (message: string) => void;
}) {
  const { label, error, retry, client, notify } = props;
  return (
    <div className="list-state">
      <WarningCircle size={20} aria-hidden />
      <strong role="alert">无法读取 {label}</strong>
      <p>{error}</p>
      <div className="actions">
        <Button disabled={client === undefined} onClick={retry}>
          重试
        </Button>
        <Button
          type="text"
          disabled={client === undefined}
          onClick={() => {
            void client?.settings('mcp').catch((reason: unknown) => notify(messageOf(reason)));
          }}
        >
          连接设置
        </Button>
      </div>
    </div>
  );
}
