import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { ArrowUpRight } from '@phosphor-icons/react';
import { Button } from '@topos/ui/controls.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { RepositoryItem } from '../reader.js';
import type { RepositoryClient, ViewQuery } from './client.js';
import { itemStatus, SyncStatus } from './controls.js';
import { markdownBody } from './markdown.js';
import { messageOf, useDelayedPending } from './use-repository-list.js';

export function ItemDetail(props: {
  readonly client: RepositoryClient;
  readonly query: ViewQuery;
  readonly selected: number;
  readonly back: () => void;
}) {
  const { client, query, selected, back } = props;
  const [item, setItem] = useState<RepositoryItem>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const loading = useDelayedPending(item === undefined && error === undefined);
  const label = query.kind === 'issues' ? 'Issues' : 'PR';

  useEffect(() => {
    let active = true;
    void client
      .detail(query, selected)
      .then((value) => {
        if (active) {
          setItem(value);
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(messageOf(reason));
        }
      });
    return () => {
      active = false;
    };
  }, [client, query, selected, attempt]);

  useLayoutEffect(() => {
    if (item !== undefined && body.current !== null) {
      body.current.replaceChildren(
        markdownBody(item.body, item.url, (url) => {
          void client.openExternal(url).catch((reason: unknown) => setNotice(messageOf(reason)));
        }),
      );
      heading.current?.focus({ preventScroll: true });
    }
  }, [client, item]);

  return (
    <div
      className="detail"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          back();
        }
      }}
    >
      <header className="detail-toolbar">
        <BackButton onClick={back}>返回 {label}</BackButton>
        {item && (
          <Button
            type="text"
            icon={<ArrowUpRight size={16} />}
            iconPlacement="end"
            onClick={() => {
              void client
                .openExternal(item.url)
                .catch((reason: unknown) => setNotice(messageOf(reason)));
            }}
          >
            在 GitHub 查看
          </Button>
        )}
      </header>
      <article className="detail-body" tabIndex={0} aria-label="条目正文">
        {loading && <SyncStatus>正在读取详情…</SyncStatus>}
        {error && (
          <div className="list-state">
            <p role="alert">{error}</p>
            <Button
              onClick={() => {
                setError(undefined);
                setAttempt((value) => value + 1);
              }}
            >
              重试
            </Button>
          </div>
        )}
        {item && (
          <>
            <div className="detail-meta">
              #{item.number} · {itemStatus(item.state, query.kind).label}
            </div>
            <h1 className="detail-title" ref={heading} tabIndex={-1}>
              {item.title}
            </h1>
            <div ref={body} />
          </>
        )}
      </article>
      {notice && (
        <p className="detail-notice" role="alert">
          {notice}
        </p>
      )}
    </div>
  );
}
