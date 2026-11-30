import { SkillCatalogCards } from './SkillCatalogCards.js';
import { HubCatalog } from './HubCatalog.js';
import { usePageLocation } from '@topos/ui/shared/ui/use-page-location.js';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Select } from 'antd';
import {
  BookOpen,
  Package as Cube,
  Sparkles as Sparkle,
  Upload as UploadSimple,
} from '@topos/ui/icons.js';
import { ActionButton, CollectionShell } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SKILL_SURFACE, type SkillSurfaceWorkspaceListing } from '../browser.js';
import type { CatalogItem } from '../library-types.js';
import { CATEGORY_LABELS, libraryCall, type LibraryItem } from './library-client.js';
import { SkillReaderPage, type LeaveGuard } from './SkillReaderPage.js';
import { SkillCopyDialog } from './SkillCopyDialog.js';
import { SkillReferenceDialog, type SkillReferenceLink } from './SkillReferenceDialog.js';
import { SkillImportDialog } from './SkillImportDialog.js';
import { SkillSourceSwitch } from './SkillSourceSwitch.js';
import { useResourceNavigation } from './use-resource-navigation.js';
import { LocalSkillActions } from './LocalSkillActions.js';
import './skill-catalog.css';
import './skill-v6-dialogs.overlay.css';

interface Listing {
  readonly status: string;
  readonly items: readonly LibraryItem[];
  readonly stateError?: boolean;
}
export function SkillCatalogPage(props: {
  readonly client: PluginSurfaceClient;
  readonly listing: SkillSurfaceWorkspaceListing;
}) {
  const navigation = useResourceNavigation(props.client);
  const call = useMemo(() => libraryCall(props.client), [props.client]);
  const [scope, setScope] = useState('user');
  const [workspaceId, setWorkspaceId] = useState(props.listing.currentWorkspaceId);
  const [tab, setTab] = useState('public');
  const [hubSource, setHubSource] = useState('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('name');
  const [response, setResponse] = useState<{ key: string; listing: Listing }>();
  const requestKey = JSON.stringify([scope, workspaceId, tab]);
  const listing = response?.key === requestKey ? response.listing : undefined;
  const [failure, setFailure] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = usePageLocation<LibraryItem | undefined>(props.client, undefined);
  const [linked, setLinked] = useState<{
    key: string;
    workspaceId: string;
    link: SkillReferenceLink;
  }>();
  const [dialog, setDialog] = useState<'copy' | 'reference' | 'import'>();
  const guard = useRef<LeaveGuard>((next) => next());
  useEffect(() => {
    let active = true;
    setResponse(undefined);
    setFailure(false);
    const method = tab === 'public' ? 'skill.catalog.list' : 'skill.local.list';
    void call<Listing>(method, { scope, workspaceId })
      .then((reply) => {
        if (active) {
          setResponse({ key: requestKey, listing: reply });
        }
      })
      .catch(() => {
        if (active) {
          setFailure(true);
        }
      });
    return () => {
      active = false;
    };
  }, [call, scope, workspaceId, tab, retry, requestKey]);
  const visible = (listing?.items ?? [])
    .filter(
      (item) =>
        [item.displayName, item.description, item.author].some((value) =>
          value?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
        ) &&
        (category === 'all' || item.categories?.includes(category)),
    )
    .sort((a, b) =>
      sort === 'updated'
        ? (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
        : a.displayName.localeCompare(b.displayName, 'zh-CN'),
    );
  let status: 'loading' | 'error' | 'ready' | 'empty' | 'no-results' = 'loading';
  if (failure) {
    status = 'error';
  } else if (listing !== undefined) {
    status = visible.length === 0 ? 'no-results' : 'ready';
    if (listing.items.length === 0) {
      status = 'empty';
    }
  }
  let detailActions: ReactNode = null;
  if (selected?.resource.kind === 'catalog') {
    detailActions = (
      <>
        <ActionButton onClick={() => setDialog('copy')}>创建本地副本</ActionButton>
        <ActionButton emphasis="primary" onClick={() => setDialog('reference')}>
          {linked?.key === JSON.stringify(selected.resource) && linked.workspaceId === workspaceId
            ? `已添加到${linked.link.displayName}`
            : '添加到智能体'}
        </ActionButton>
      </>
    );
  } else if (selected !== undefined) {
    detailActions = (
      <LocalSkillActions
        key={JSON.stringify(selected.resource)}
        item={selected}
        workspaceId={workspaceId}
        client={props.client}
        onChanged={() => setRetry((n) => n + 1)}
        onRemoved={() => {
          setSelected(undefined);
          setRetry((n) => n + 1);
        }}
      />
    );
  }
  const remote = scope === 'remote';
  const showOnline = onlineCatalog(tab, scope);
  const localCards = (
    <SkillCatalogCards
      items={visible}
      onSelect={setSelected}
      publicCatalog={tab === 'public'}
      sourceFilter={hubSource}
    />
  );
  return (
    <main className="skill-v6-page">
      {listing?.stateError ? (
        <div role="alert">启用状态暂时无法读取，请检查本机资料后重试。</div>
      ) : null}
      {navigation.failed ? <p role="alert">插件集合暂时无法打开，请重试或使用侧栏入口。</p> : null}
      <CollectionShell
        title="技能"
        headingPresentation="hidden"
        description="管理已安装的技能，或从公开来源发现更多技能。"
        frame="catalog"
        searchPresentation="field"
        segments={{
          label: '资源类型',
          value: SKILL_SURFACE.id,
          items: [
            ...(navigation.available ? [{ id: 'resources', label: '插件' }] : []),
            { id: SKILL_SURFACE.id, label: SKILL_SURFACE.title },
          ],
          onChange: (id) => {
            if (id === 'resources') {
              navigation.open();
            }
          },
        }}
        query={query}
        onQuery={(next) => {
          setQuery(next);
          if (next === '') {
            setCategory('all');
          }
        }}
        status={onlineCatalog(tab, scope) ? 'ready' : status}
        tabs={{
          label: '技能来源',
          value: tab,
          onChange: setTab,
          items: [
            {
              id: 'public',
              label: '公开技能',
            },
            {
              id: 'local',
              label: '本地技能',
              ...(tab === 'local' && listing !== undefined ? { count: listing.items.length } : {}),
            },
          ],
        }}
        {...localCategoryProps(tab, category, setCategory)}
        tabActions={
          tab === 'public' ? undefined : (
            <div className="skill-catalog-tools">
              <Select
                aria-label="排序"
                variant="borderless"
                value={sort}
                onChange={setSort}
                options={[
                  { value: 'name', label: '按名称排序' },
                  { value: 'updated', label: '最近更新' },
                ]}
              />
            </div>
          )
        }
        scopeActions={
          <>
            <Select
              aria-label="范围"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'user', label: '当前电脑 / 全局' },
                { value: 'workspace', label: '当前电脑 / 当前工作区' },
                { value: 'remote', label: '远程设备' },
              ]}
            />
            {scope === 'workspace' ? (
              <Select
                aria-label="工作区"
                variant="borderless"
                value={workspaceId}
                onChange={setWorkspaceId}
                options={props.listing.workspaces.map((row) => ({
                  value: row.id,
                  label: row.name,
                }))}
              />
            ) : null}
          </>
        }
        actions={
          <div className="skill-catalog-tools">
            <ActionButton
              icon={<UploadSimple size={14} strokeWidth={1.8} />}
              disabled={remote}
              onClick={() => setDialog('import')}
            >
              导入技能
            </ActionButton>
          </div>
        }
        empty={{
          title: remote ? '远程设备未连接' : '此范围暂无技能',
          icons: [
            <Cube key="resource" size={28} />,
            <BookOpen key="document" size={28} />,
            <Sparkle key="method" size={28} />,
          ],
          action: remote ? undefined : (
            <ActionButton emphasis="primary" onClick={() => setDialog('import')}>
              导入技能
            </ActionButton>
          ),
          description: remote
            ? '连接能力尚未提供。请选择当前电脑的全局或工作区范围，继续使用本机技能。'
            : '可导入本机目录或压缩包。公开技能仅展示已配置的真实来源。',
        }}
        error={{
          message: '技能目录读取失败，筛选条件已保留。',
          retry: () => setRetry((n) => n + 1),
        }}
        detail={
          selected === undefined
            ? undefined
            : {
                onBack: () => guard.current(() => setSelected(undefined)),
                content: (
                  <SkillReaderPage
                    key={JSON.stringify(selected.resource)}
                    item={selected}
                    call={call}
                    guard={guard}
                    actions={detailActions}
                    sources={
                      <SkillSourceSwitch
                        key={JSON.stringify(selected.resource)}
                        item={selected}
                        call={call}
                        workspaceId={workspaceId}
                        onSelect={(item) => guard.current(() => setSelected(item))}
                      />
                    }
                  />
                ),
              }
        }
      >
        {showOnline ? (
          <HubCatalog
            localCatalog={localCards}
            call={call}
            client={props.client}
            query={query}
            scope={scope}
            workspaceId={workspaceId}
            onChanged={() => setRetry((n) => n + 1)}
            sourceFilter={hubSource}
            onSourceFilter={setHubSource}
            hasLocalCatalog={(listing?.items.length ?? 0) > 0}
          />
        ) : (
          localCards
        )}
        {publicCatalogFailure(tab, failure, () => setRetry((n) => n + 1))}
      </CollectionShell>
      {dialog === 'copy' && selected !== undefined ? (
        <SkillCopyDialog
          item={selected}
          workspaceId={workspaceId}
          call={call}
          onClose={() => setDialog(undefined)}
          onCopied={(receipt) => {
            setSelected({
              ...(selected.resource.kind === 'catalog' ? { source: selected as CatalogItem } : {}),
              name: receipt.name,
              displayName: receipt.displayName,
              resource: receipt.resource,
            });
            setRetry((n) => n + 1);
          }}
        />
      ) : null}
      {dialog === 'reference' && selected !== undefined ? (
        <SkillReferenceDialog
          item={selected}
          workspaceId={workspaceId}
          call={call}
          onClose={() => setDialog(undefined)}
          onAdded={(link) =>
            setLinked({ key: JSON.stringify(selected.resource), workspaceId, link })
          }
          onRemoved={() => setLinked(undefined)}
        />
      ) : null}
      {dialog === 'import' ? (
        <SkillImportDialog
          client={props.client}
          call={call}
          workspaceId={workspaceId}
          onClose={() => setDialog(undefined)}
          onImported={() => setRetry((n) => n + 1)}
        />
      ) : null}
    </main>
  );
}

function onlineCatalog(tab: string, scope: string) {
  return tab === 'public' && scope !== 'remote';
}

function localCategoryProps(tab: string, category: string, onChange: (value: string) => void) {
  if (tab === 'public') {
    return {};
  }
  return {
    categories: {
      label: '技能分类',
      value: category,
      onChange,
      items: Object.entries(CATEGORY_LABELS).map(([id, label]) => ({ id, label })),
    },
  };
}

function publicCatalogFailure(tab: string, failure: boolean, retry: () => void) {
  if (tab !== 'public' || !failure) {
    return null;
  }
  return (
    <p role="alert">
      随附和导入的技能目录暂时无法读取。<ActionButton onClick={retry}>重试</ActionButton>
    </p>
  );
}
