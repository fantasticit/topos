import { ArrowLeft, ArrowUpRight } from '@phosphor-icons/react';
import { Select } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { RepositoryItem } from '../reader.js';
import type { Agent, RepositoryClient, ViewQuery } from './client.js';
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
  const [agents, setAgents] = useState<readonly Agent[]>();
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
    void client
      .agents()
      .catch(() => [])
      .then((value) => {
        if (active) {
          setAgents(value);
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
        <Button type="text" icon={<ArrowLeft size={16} />} onClick={back}>
          返回 {label}
        </Button>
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
      <footer className="repair">
        {item && (
          <RepairControls
            item={item}
            agents={agents}
            client={client}
            query={query}
            fail={(reason) => setNotice(messageOf(reason))}
          />
        )}
      </footer>
    </div>
  );
}

function RepairControls(props: {
  readonly item: RepositoryItem;
  readonly agents: readonly Agent[] | undefined;
  readonly client: RepositoryClient;
  readonly query: ViewQuery;
  readonly fail: (reason: unknown) => void;
}) {
  const { item, agents, client, query, fail } = props;
  const [agent, setAgent] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState<string>();
  const open = (id: string) => void client.openConversation(id).catch(fail);
  async function start(id: string) {
    setBusy(true);
    try {
      const result = await client.repair(query, item, id);
      setSession(result.sessionId);
      open(result.sessionId);
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }
  if (session !== undefined) {
    return <Button onClick={() => open(session)}>打开修复对话</Button>;
  }
  if (query.kind === 'pulls' && item.head === undefined) {
    return <p>无法确认此 PR 的源提交。</p>;
  }
  if (agents === undefined) {
    return <SyncStatus>正在检查代码代理…</SyncStatus>;
  }
  if (!agents.some((option) => option.detail === undefined)) {
    return (
      <>
        <p>请先配置 Claude Code 或 Codex。</p>
        <Button
          onClick={() => {
            void client.settings('agent-runtimes').catch(fail);
          }}
        >
          运行时设置
        </Button>
      </>
    );
  }
  return (
    <>
      <Select
        aria-label="代码代理"
        placeholder="选择代码代理"
        options={agents.map((option) => ({
          value: option.id,
          label: option.detail ? `${option.label}（${option.detail}）` : option.label,
          disabled: option.detail !== undefined,
        }))}
        onChange={setAgent}
      />
      <Button
        type="primary"
        loading={busy}
        disabled={agent === undefined}
        onClick={() => {
          if (agent !== undefined) {
            void start(agent);
          }
        }}
      >
        创建修复对话
      </Button>
    </>
  );
}
