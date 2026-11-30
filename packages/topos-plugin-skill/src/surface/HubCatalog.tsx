import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, Segmented, Select } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { HubFailure, HubPage, HubSkill } from '../hub-types.js';
import type { HubInstallReceipt } from '../hub-install.js';
import type { LibraryCall } from './library-client.js';
import { HubSourceManager, type HubSourcesReply } from './HubSourceManager.js';
import { HubDetail } from './HubDetail.js';
import './skill-hub.css';

import { hubRead, loadHubGroups, type HubGroup as Group } from './hub-catalog-client.js';

export function HubCatalog(props: {
  readonly localCatalog?: ReactNode;
  readonly sourceFilter: string;
  readonly onSourceFilter: (value: string) => void;
  readonly hasLocalCatalog?: boolean;
  readonly call: LibraryCall;
  readonly client: PluginSurfaceClient;
  readonly query: string;
  readonly scope: string;
  readonly workspaceId: string;
  readonly onChanged: () => void;
}) {
  const [settings, setSettings] = useState<HubSourcesReply>();
  const [groups, setGroups] = useState<readonly Group[]>([]);
  const [installed, setInstalled] = useState<readonly HubInstallReceipt[]>([]);
  const filter = props.sourceFilter;
  const setFilter = (value: string) => {
    setCategorySelection('all');
    props.onSourceFilter(value);
  };
  const [managing, setManaging] = useState(false);
  const [selected, setSelected] = useState<HubSkill>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const { call, query, scope, workspaceId } = props;
  const [categorySelection, setCategorySelection] = useState('all');
  const categoryBySource = useMemo<Record<string, string>>(
    () =>
      categorySelection === 'all'
        ? {}
        : Object.fromEntries([JSON.parse(categorySelection) as [string, string]]),
    [categorySelection],
  );
  const [sort, setSort] = useState('downloads');
  const categoryKey = JSON.stringify(categoryBySource);
  const requestKey = JSON.stringify([query, sort, categoryKey, scope, workspaceId, retry]);
  const keyRef = useRef(requestKey);
  keyRef.current = requestKey;
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(undefined);
    setGroups([]);
    void hubRead(() =>
      call<{ items: readonly HubInstallReceipt[] }>('skill.hub.installed', { scope, workspaceId }),
    )
      .then((local) => {
        if (active) {
          setInstalled(local.items);
        }
      })
      .catch(() => {
        if (active) {
          setInstalled([]);
        }
      });
    const timer = setTimeout(() => {
      void hubRead(() => call<HubSourcesReply>('skill.hub.sources'))
        .then(async (sources) => {
          if (!active) {
            return;
          }
          setSettings(sources);
          setLoading(false);
          if (
            !['all', 'local-catalog'].includes(filter) &&
            !sources.sources.some((one) => one.id === filter)
          ) {
            setFilter('all');
          }
          setGroups(
            sources.sources
              .filter((source) => source.enabled)
              .map((source) => ({ source, items: [], next: null, loading: true })),
          );
          await loadHubGroups(call, sources.sources, query, sort, categoryBySource, (group) => {
            if (active) {
              setGroups((rows) =>
                rows.map((one) => (one.source.id === group.source.id ? group : one)),
              );
            }
          });
        })
        .catch((failure: unknown) => {
          if (active) {
            setError(failure instanceof Error ? failure.message : '技能来源无法读取，请重试。');
          }
        })
        .finally(() => {
          if (active) {
            setLoading(false);
          }
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [call, query, categoryBySource, sort, scope, workspaceId, retry]);
  const receipt = (item: HubSkill) =>
    installed.find(
      (one) => one.sourceId === item.sourceId && one.slug === item.slug && one.owner === item.owner,
    );
  const more = async (group: Group) => {
    setGroups((rows) => rows.map((one) => (one === group ? { ...one, loading: true } : one)));
    try {
      const result = await hubRead(() =>
        call<HubPage & { error?: HubFailure }>('skill.hub.list', {
          sourceId: group.source.id,
          query,
          category: categoryBySource[group.source.id] ?? 'all',
          sort,
          page: group.next,
        }),
      );
      if (keyRef.current !== requestKey) {
        return;
      }
      const unique = new Map(
        [...group.items, ...result.items].map((item) => [
          JSON.stringify([item.owner, item.slug]),
          item,
        ]),
      );
      setGroups((rows) =>
        rows.map((one) =>
          one.source.id === group.source.id
            ? {
                ...group,
                loading: false,
                items: [...unique.values()],
                next: result.next,
                ...(result.error ? { error: result.error } : {}),
              }
            : one,
        ),
      );
    } catch (failure) {
      if (keyRef.current !== requestKey) {
        return;
      }
      setError(failure instanceof Error ? failure.message : '下一页未能读取，请重试。');
      setGroups((rows) =>
        rows.map((one) => (one.source.id === group.source.id ? { ...one, loading: false } : one)),
      );
    }
  };
  return (
    <section className="skill-hub-catalog" aria-label="在线技能源">
      <div className="skill-hub-toolbar">
        <Segmented
          aria-label="筛选技能源"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: '全部' },
            ...(props.hasLocalCatalog || filter === 'local-catalog'
              ? [{ value: 'local-catalog', label: '随附和已导入' }]
              : []),
            ...(settings?.sources ?? []).map((source) => ({
              value: source.id,
              label: source.name,
            })),
          ]}
        />
        <Select
          aria-label="技能分类"
          value={categorySelection}
          onChange={setCategorySelection}
          options={[
            { value: 'all', label: '全部分类' },
            ...groups
              .filter((group) => filter === 'all' || group.source.id === filter)
              .flatMap((group) =>
                (group.categories ?? []).map((one) => ({
                  value: JSON.stringify([group.source.id, one.id]),
                  label: filter === 'all' ? `${group.source.name} · ${one.label}` : one.label,
                })),
              ),
          ]}
        />
        <Select
          aria-label="公开目录排序"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'downloads', label: '按下载量排序' },
            { value: 'updated', label: '最近更新' },
          ]}
        />
        <Button disabled={!settings} onClick={() => setManaging(true)}>
          管理来源
        </Button>
      </div>
      {error ? (
        <Alert
          type="error"
          role="alert"
          description={error}
          action={<Button onClick={() => setRetry((n) => n + 1)}>重试</Button>}
        />
      ) : null}
      {filter !== 'local-catalog' && loading ? <p role="status">正在读取技能来源…</p> : null}
      {!loading && groups.length === 0 && !error ? (
        <div className="skill-hub-empty" role="status">
          <strong>尚未启用技能来源</strong>
          <p>添加或启用来源后，可浏览公开技能。</p>
          <Button onClick={() => setManaging(true)} disabled={!settings}>
            管理来源
          </Button>
        </div>
      ) : null}
      {settings?.sources.some((source) => source.id === filter && !source.enabled) ? (
        <p role="status">所选来源已停用。请在“管理来源”中启用后重试。</p>
      ) : null}
      {props.localCatalog}
      {groups.some((group) => group.error && (filter === 'all' || filter === group.source.id)) ? (
        <div className="skill-hub-failure" role="alert">
          <span>
            无法连接
            {groups
              .filter((group) => group.error && (filter === 'all' || filter === group.source.id))
              .map((group) => group.source.name)
              .join('、')}
            。请检查网络后重试。
          </span>
          <Button onClick={() => setRetry((n) => n + 1)}>重试</Button>
          {groups
            .filter(
              (group) => group.error?.host && (filter === 'all' || filter === group.source.id),
            )
            .map((group) => (
              <Button
                key={group.source.id}
                onClick={() => {
                  void props.client
                    .call('network.authorize', { host: group.error!.host })
                    .then(() => setRetry((n) => n + 1))
                    .catch((failure: Error) => setError(failure.message));
                }}
              >
                授权访问 {group.source.name}
              </Button>
            ))}
        </div>
      ) : null}
      {groups
        .filter(
          (group) =>
            (filter === 'all' || group.source.id === filter) &&
            (categorySelection === 'all' || categoryBySource[group.source.id] !== undefined),
        )
        .map((group) => (
          <section key={group.source.id} className="skill-hub-group" aria-label={group.source.name}>
            <h3>{group.source.name}</h3>
            {group.loading ? <p role="status">正在读取此来源…</p> : null}
            {group.error ? <small>此来源暂时无法连接。</small> : null}
            {group.categoryError && !group.error ? (
              <small>分类暂时不可用，仍可浏览此来源。</small>
            ) : null}
            {!group.loading && !group.error && !group.items.length ? (
              <p className="skill-hub-hint">此来源没有符合筛选条件的公开技能。</p>
            ) : null}
            <div className="skill-hub-grid">
              {group.items.map((item) => {
                const local = receipt(item);
                return (
                  <button
                    type="button"
                    className="skill-resource-card"
                    key={JSON.stringify([item.owner, item.slug])}
                    onClick={() => setSelected(item)}
                  >
                    <span className="skill-resource-heading">
                      <strong>{item.name}</strong>
                    </span>
                    <span className="skill-resource-description">
                      {item.summary || '打开说明，阅读技能内容与附带文件。'}
                    </span>
                    <span className="skill-resource-meta">
                      {item.publisherName ? <span>{item.publisherName}</span> : null}
                      {item.downloads === undefined ? null : (
                        <span>{item.downloads.toLocaleString()} 次下载</span>
                      )}
                      {!item.installs ? null : <span>{item.installs.toLocaleString()} 次安装</span>}
                      {item.version ? <span>{item.version}</span> : null}
                      <span className="skill-hub-read-action">
                        {installationLabel(item, local)} →
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            {group.next ? (
              <Button loading={group.loading === true} onClick={() => void more(group)}>
                加载更多
              </Button>
            ) : null}
          </section>
        ))}
      {managing && settings ? (
        <HubSourceManager
          settings={settings}
          call={call}
          client={props.client}
          onClose={() => setManaging(false)}
          onSaved={() => {
            setFilter('all');
            setRetry((n) => n + 1);
          }}
        />
      ) : null}
      {selected ? (
        <HubDetail
          key={JSON.stringify(selected)}
          item={selected}
          sourceName={
            settings?.sources.find((source) => source.id === selected.sourceId)?.name ?? ''
          }
          call={call}
          client={props.client}
          scope={scope}
          workspaceId={workspaceId}
          installed={receipt(selected)}
          onRefreshCatalog={() => {
            setSelected(undefined);
            setRetry((n) => n + 1);
          }}
          onClose={() => setSelected(undefined)}
          onChanged={() => {
            setSelected(undefined);
            setRetry((n) => n + 1);
            props.onChanged();
          }}
        />
      ) : null}
    </section>
  );
}

function installationLabel(item: HubSkill, local: HubInstallReceipt | undefined): string {
  if (!local) {
    return '阅读并安装';
  }
  return item.version && local.version !== item.version ? '有更新' : '已安装';
}
