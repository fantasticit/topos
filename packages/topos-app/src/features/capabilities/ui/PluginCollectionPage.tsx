import { usePageLocation } from '@topos/ui/shared/ui/use-page-location.js';
import { InstallationReceipts } from './InstallationReceipts.js';
import { LocalPluginCatalog } from './LocalPluginCatalog.js';
import { ChoiceStrip } from '@topos/ui/v6.js';
import { Monitor } from 'lucide-react';
import { InstalledPluginGroups } from './InstalledPluginGroups.js';
import { Select } from 'antd';
import { EmptyState } from '@topos/ui/shared/ui/EmptyState.js';
import {
  ChevronDown as CaretDown,
  Package,
  Plug,
  Plus,
  Puzzle as PuzzlePiece,
  Upload as UploadSimple,
} from '@topos/ui/icons.js';
import { ActionButton, AnchoredMenu, CollectionShell } from '@topos/ui/v6.js';
import { useCallback, useState } from 'react';
import {
  capabilityRowsOf,
  pluginCatalogRowsOf,
  pluginConfigEntries,
} from '@/features/capabilities/model/plugin-collection.js';
import { usePluginResource } from '@/features/capabilities/application/use-plugin-resource.js';
import type {
  PluginInstallPreview,
  PluginManagementBridge,
} from '@/features/capabilities/model/plugin-management.js';
import { installReceiptOf } from '@/features/capabilities/model/plugin-management.js';
import { PluginCommandsAlert } from './PluginCommandsAlert.js';
import { RejectedCommands } from './RejectedCommands.js';
import type { PluginCommandsRead, ShownRejection } from '@/features/capabilities/model/index.js';
import { PluginDetailPage } from './PluginDetailPage.js';
import { InstalledPluginDetails } from './InstalledPluginCard.js';
import { PluginDraftList } from './PluginDraftList.js';
import { PluginInstallDialog } from './PluginInstallDialog.js';
import styles from './plugin-management.module.css';

type Catalog = ReturnType<typeof pluginCatalogRowsOf>;
type Capabilities = ReturnType<typeof capabilityRowsOf>;
export interface PluginCollectionPageProps {
  readonly location?: Parameters<typeof usePageLocation>[0] | undefined;
  readonly bridge: PluginManagementBridge | undefined;
  readonly catalog: readonly Catalog[number][];
  readonly capabilities: readonly Capabilities[number][];
  readonly onConfigure: ((pluginId: string) => void) | undefined;
  readonly onSetEnabled: ((id: string, enabled: boolean) => void | Promise<void>) | undefined;
  readonly read: PluginCommandsRead | undefined;
  readonly onRetryCommands: (() => Promise<void>) | undefined;
  readonly rejections: ReadonlyMap<string, readonly ShownRejection[]>;
  readonly orphans: readonly ShownRejection[];
  readonly modes?: readonly { readonly id: string; readonly label: string }[] | undefined;
  readonly onMode?: ((id: string) => void) | undefined;
}

export function PluginCollectionPage(props: PluginCollectionPageProps) {
  const { bridge } = props;
  const load = useCallback(async () => {
    const listed = await bridge!.call('plugin.list');
    if (!Array.isArray(listed)) {
      throw new Error('INVALID_PLUGIN_CATALOG');
    }
    return { catalog: pluginCatalogRowsOf(listed), capabilities: capabilityRowsOf(listed) };
  }, [bridge]);
  const resource = usePluginResource(bridge === undefined ? undefined : load, props.catalog);
  const loadReceipts = useCallback(async () => {
    const value = await bridge!.call('plugin.installations.list');
    if (!Array.isArray(value)) {
      throw new Error('INVALID_INSTALLATIONS');
    }
    return value.map(installReceiptOf);
  }, [bridge]);
  const receipts = usePluginResource(bridge === undefined ? undefined : loadReceipts);
  const [tab, setTab] = useState('installed');
  const [source, setSource] = useState('all');
  const [sort, setSort] = useState('name');
  const [marketSource, setMarketSource] = useState('all');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = usePageLocation<string | undefined>(props.location, undefined);
  const [importing, setImporting] = useState(false);
  const [creatingSource, setCreatingSource] = useState(0);
  const [showSources, setShowSources] = useState(false);
  const [creatingPublish, setCreatingPublish] = useState(0);
  const [candidate, setCandidate] = useState<PluginInstallPreview>();
  const [installCandidate, setInstallCandidate] = useState<PluginInstallPreview>();
  const localCatalog = tab === 'local-catalog';
  const hideDrafts = draftsHidden(tab, showSources);
  const catalog = resource.value?.catalog ?? props.catalog;
  const capabilities = resource.value?.capabilities ?? props.capabilities;
  const configEntries = pluginConfigEntries(catalog, capabilities);
  const sorted = [...catalog]
    .filter(
      (row) =>
        (source === 'all' || row.source === source) &&
        `${row.capability.title} ${row.capability.description}`
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase()),
    )
    .sort(
      (left, right) =>
        (sort === 'local-first'
          ? Number(right.source === 'local') - Number(left.source === 'local')
          : 0) || left.capability.title.localeCompare(right.capability.title, 'zh-CN'),
    );
  const unloaded = (receipts.value ?? []).filter(
    (entry) =>
      entry.phase !== 'committed' ||
      !catalog.some((row) => row.id === entry.pluginId && row.digest === entry.digest),
  );
  const matchedReceipts = unloaded.filter(
    (entry) =>
      source !== 'bundled' &&
      `${entry.title} ${entry.version}`
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
  );
  const installedCount =
    catalog.length + unloaded.filter((entry) => entry.phase === 'committed').length;
  const newSource = () => {
    setTab('market');
    setShowSources(true);
    setCreatingSource((value) => value + 1);
  };
  const changed = () => {
    void receipts.refresh();
    void resource.refresh();
  };
  const onSetEnabled =
    props.onSetEnabled === undefined
      ? undefined
      : async (id: string, enabled: boolean) => {
          await props.onSetEnabled!(id, enabled);
          await resource.refresh();
        };
  return (
    <section className={styles.page} data-view="plugins">
      <CollectionShell
        title="插件"
        headingPresentation="hidden"
        searchPresentation="field"
        frame="catalog"
        query={query}
        onQuery={setQuery}
        segments={{
          label: '资源类型',
          value: 'plugins',
          items: [{ id: 'plugins', label: '插件' }, ...(props.modes ?? [])],
          onChange: (id) => {
            if (id !== 'plugins') {
              props.onMode?.(id);
            }
          },
        }}
        tabs={{
          label: '插件范围',
          value: tab,
          items: [
            { id: 'installed', label: '已安装', count: installedCount },
            { id: 'local-catalog', label: '本地插件' },
            {
              id: 'market',
              label: (
                <>
                  插件市场 <span className={styles.shortStatus}>未连接</span>
                </>
              ),
            },
            ...(tab === 'drafts' ? [{ id: 'drafts', label: '发布草稿' }] : []),
          ],
          onChange: setTab,
        }}
        actions={
          <div className={styles.actions}>
            <ActionButton
              emphasis="tool"
              icon={<UploadSimple size={16} />}
              disabled={bridge === undefined}
              onClick={() => {
                setTab('drafts');
                setCreatingPublish((value) => value + 1);
              }}
            >
              发布插件
            </ActionButton>
            <AnchoredMenu
              menu={{
                selectable: true,
                selectedKeys: [`filter:${tab === 'market' ? marketSource : source}`],
                items: [
                  { key: 'market', label: '浏览插件目录' },
                  { key: 'source', label: '通过来源链接' },
                  { key: 'local', label: '从本机包或目录安装' },
                  { type: 'divider' },
                  { key: 'drafts', label: '发布草稿' },
                  {
                    key: 'filter',
                    label: '来源筛选',
                    children: [
                      { key: 'filter:all', label: '全部来源' },
                      ...(tab === 'market'
                        ? [{ key: 'filter:community', label: '社区来源' }]
                        : [
                            { key: 'filter:bundled', label: '随应用提供' },
                            { key: 'filter:local', label: '本地安装' },
                          ]),
                    ],
                  },
                ],
                onClick: ({ key }) => {
                  if (key.startsWith('filter:')) {
                    (tab === 'market' ? setMarketSource : setSource)(key.slice(7));
                  }
                  if (key === 'drafts') {
                    setTab('drafts');
                  }
                  if (key === 'market') {
                    setTab('market');
                  }
                  if (key === 'source') {
                    newSource();
                  }
                  if (key === 'local') {
                    setInstallCandidate(undefined);
                    setImporting(true);
                  }
                },
              }}
            >
              <ActionButton
                emphasis="secondary"
                icon={<Plus size={14} />}
                disabled={bridge === undefined}
              >
                添加插件 <CaretDown size={14} />
              </ActionButton>
            </AnchoredMenu>
          </div>
        }
        tabActions={
          <div className={styles.actions}>
            <InstalledSort tab={tab} value={sort} onChange={setSort} />
            <Monitor size={14} />
            <Select
              aria-label="安装范围"
              value="global"
              options={[{ value: 'global', label: '当前电脑 / 全局' }]}
              suffixIcon={<CaretDown size={13} />}
            />
          </div>
        }
        layout="rows"
        status={collectionStatus(
          tab,
          resource.status,
          catalog.length + unloaded.length + (receipts.status === 'error' ? 1 : 0),
          sorted.length + matchedReceipts.length + (receipts.status === 'error' ? 1 : 0),
        )}
        empty={{
          title: '尚未安装插件',
          icons: [
            <Plug key="connection" size={28} />,
            <Package key="package" size={28} />,
            <PuzzlePiece key="extension" size={28} />,
          ],
          description: '可浏览目录或检查完整的本地插件目录。',
          action: (
            <ActionButton
              emphasis="primary"
              disabled={bridge === undefined}
              onClick={() => setTab('market')}
            >
              浏览插件市场
            </ActionButton>
          ),
        }}
        error={{
          message: '插件目录暂时无法读取，请重试。',
          retry: () => void resource.refresh(),
        }}
        detail={
          detail === undefined
            ? undefined
            : {
                content: (
                  <PluginDetailPage
                    pluginId={detail}
                    catalogRow={catalog.find((row) => row.id === detail)}
                    moduleNavigation={
                      <ChoiceStrip
                        label="资源类型"
                        value="plugins"
                        items={[{ id: 'plugins', label: '插件' }, ...(props.modes ?? [])]}
                        onChange={(id) => {
                          setDetail(undefined);
                          if (id !== 'plugins') {
                            props.onMode?.(id);
                          }
                        }}
                      />
                    }
                    capabilities={capabilities}
                    onSetEnabled={onSetEnabled}
                    dependencyConfigurations={configEntries
                      .filter((entry) =>
                        catalog
                          .find((row) => row.id === detail)
                          ?.dependencies?.includes(entry.pluginId),
                      )
                      .flatMap((entry) =>
                        props.onConfigure === undefined
                          ? []
                          : [
                              {
                                id: entry.pluginId,
                                title: entry.settings?.title ?? '连接设置',
                                open: () => props.onConfigure?.(entry.pluginId),
                              },
                            ],
                      )}
                    statusDetails={
                      <InstalledPluginDetails
                        pluginId={detail}
                        capabilities={capabilities}
                        rejections={props.rejections}
                      />
                    }
                    bridge={bridge}
                    onConfigure={
                      configEntries.some((entry) => entry.pluginId === detail) &&
                      props.onConfigure !== undefined
                        ? () => props.onConfigure?.(detail)
                        : undefined
                    }
                  />
                ),
                onBack: () => setDetail(undefined),
              }
        }
      >
        <div className={styles.content}>
          {props.read === 'failed' || props.read === 'stale' ? (
            <PluginCommandsAlert stale={props.read === 'stale'} onRetry={props.onRetryCommands} />
          ) : null}
          {tab === 'installed' ? (
            <>
              {query !== '' || source !== 'all' ? (
                <div className={styles.filters}>
                  <span>{sorted.length + matchedReceipts.length} 项结果</span>
                  <ActionButton
                    emphasis="tool"
                    onClick={() => {
                      setQuery('');
                      setSource('all');
                    }}
                  >
                    清除筛选
                  </ActionButton>
                </div>
              ) : null}
              <InstalledPluginGroups
                rows={sorted}
                query={query}
                bridge={bridge}
                capabilities={capabilities}
                rejections={props.rejections}
                onDetail={setDetail}
                onSetEnabled={onSetEnabled}
              />
              <RejectedCommands items={props.orphans} />
              <InstallationReceipts
                bridge={bridge}
                entries={matchedReceipts}
                failed={receipts.status === 'error'}
                retry={() => void receipts.refresh()}
              />
            </>
          ) : null}
          {localCatalog ? (
            <LocalPluginCatalogSlot
              bridge={bridge}
              onPreview={(value) => {
                setInstallCandidate(value);
                setImporting(true);
              }}
            />
          ) : null}
          {tab === 'market' ? (
            <>
              <EmptyState
                title="插件目录尚未连接"
                description="当前版本尚未接入在线插件目录。来源链接仅保存为草稿，不会下载或安装插件；可从本地插件安装。"
                action={
                  <div className={styles.actions}>
                    <ActionButton
                      emphasis="primary"
                      disabled={bridge === undefined}
                      onClick={newSource}
                    >
                      管理来源
                    </ActionButton>
                    <ActionButton
                      disabled={bridge === undefined}
                      onClick={() => {
                        setInstallCandidate(undefined);
                        setImporting(true);
                      }}
                    >
                      安装本地插件
                    </ActionButton>
                  </div>
                }
              />
            </>
          ) : null}
          {/* 草稿编辑器不随集合载入状态卸载，冲突回读也保留用户输入。 */}
          {bridge === undefined ? null : (
            <div hidden={hideDrafts} inert={hideDrafts} className={styles.draftPanel}>
              <h2>{tab === 'drafts' ? '本机发布草稿' : '本机来源草稿'}</h2>
              {tab === 'drafts' ? (
                <PluginDraftList
                  key="publish"
                  bridge={bridge}
                  kind="publish-drafts"
                  create={creatingPublish}
                  onCreated={() => setCreatingPublish(0)}
                  candidate={candidate}
                  onCandidate={setCandidate}
                  query={query}
                />
              ) : (
                <PluginDraftList
                  key="sources"
                  bridge={bridge}
                  kind="sources"
                  create={creatingSource}
                  onCreated={() => setCreatingSource(0)}
                  candidate={candidate}
                  onCandidate={setCandidate}
                  query={query}
                />
              )}
            </div>
          )}
          {bridge === undefined ? <p role="status">尚未连接后台服务，暂时无法管理插件。</p> : null}
        </div>
      </CollectionShell>
      {importing && bridge !== undefined ? (
        <PluginInstallDialog
          bridge={bridge}
          initialPreview={installCandidate}
          onClose={() => {
            setImporting(false);
            setInstallCandidate(undefined);
          }}
          onChanged={changed}
          dependencyTitles={new Map(catalog.map((entry) => [entry.id, entry.capability.title]))}
        />
      ) : null}
    </section>
  );
}
function collectionStatus(tab: string, status: string, count: number, matched: number) {
  if (tab !== 'installed') {
    return 'ready';
  }
  if (status === 'loading') {
    return 'loading';
  }
  if (status === 'error') {
    return 'error';
  }
  if (count === 0 && status !== 'unavailable') {
    return 'empty';
  }
  return matched === 0 && count > 0 ? 'no-results' : 'ready';
}
function LocalPluginCatalogSlot(props: {
  bridge: PluginManagementBridge | undefined;
  onPreview: (value: PluginInstallPreview) => void;
}) {
  return props.bridge ? (
    <LocalPluginCatalog bridge={props.bridge} onPreview={props.onPreview} />
  ) : (
    <p role="status">后台服务尚未连接。</p>
  );
}

function draftsHidden(tab: string, showSources: boolean) {
  return tab !== 'drafts' && (tab !== 'market' || !showSources);
}

function InstalledSort(props: { tab: string; value: string; onChange: (value: string) => void }) {
  return props.tab !== 'installed' ? null : (
    <Select
      aria-label="插件排序"
      value={props.value}
      onChange={props.onChange}
      options={[
        { value: 'name', label: '按名称排序' },
        { value: 'local-first', label: '本地安装优先' },
      ]}
    />
  );
}
