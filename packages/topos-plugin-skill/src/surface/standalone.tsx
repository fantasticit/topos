import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { Alert, Empty, Select } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

import {
  skillWorkspaceListingOf,
  type SkillSurfaceItem,
  type SkillSurfaceWorkspaceListing,
} from '../browser.js';
import {
  paintSurfaceRoot,
  surfaceAppearanceOf,
  type SkillSurfaceAppearance,
} from './appearance.js';
import { SkillCard } from './SkillCard.js';
import { SkillDetail } from './SkillDetail.js';
import { SkillInstaller } from './SkillInstaller.js';
import { SkillRemoveDialog } from './SkillRemoveDialog.js';
import { SkillTabs } from './SkillTabs.js';
import {
  SKILL_TAB_LABELS,
  isEnabled,
  labelOf,
  messageOf,
  resolveTab,
  tabsOf,
  visibleItems,
  type SkillTabId,
} from './skill-model.js';
import { createSkillSurfaceService } from './skill-surface-service.js';
import './skill-dialogs.overlay.css';
import './standalone.css';

type Notice = { readonly kind: 'success' | 'error'; readonly text: string };

const STATE_ERROR_TEXT = '技能的启用状态暂时无法读取，当前按全部启用显示。请检查本地数据后刷新。';

function trimmed(text: string): string {
  return text.replace(/[。.]\s*$/u, '');
}

function toggleNotice(item: SkillSurfaceItem, enabled: boolean): string {
  return enabled
    ? `已启用 ${labelOf(item)}。自下一轮对话起生效。`
    : `已停用 ${labelOf(item)}。自下一轮对话起，模型不再看到该技能；进行中的对话不受影响。`;
}

function removeNotice(item: SkillSurfaceItem, remaining: 'builtin' | 'user' | null): string {
  const tail = {
    builtin: '随应用提供的同名内置版本已重新生效。',
    user: '用户级的同名版本已重新生效。',
  };
  return `已删除技能 ${labelOf(item)}。${remaining === null ? '' : tail[remaining]}`;
}

export function SkillCatalog(props: {
  readonly client: PluginSurfaceClient;
  readonly listing: SkillSurfaceWorkspaceListing;
}) {
  const service = useMemo(() => createSkillSurfaceService(props.client), [props.client]);
  const [workspaceId, setWorkspaceId] = useState(props.listing.currentWorkspaceId);
  const [items, setItems] = useState<readonly SkillSurfaceItem[]>([]);
  const [stateError, setStateError] = useState(false);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<SkillTabId>('all');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>();
  const [selectedName, setSelectedName] = useState<string>();
  const [body, setBody] = useState('');
  const [reading, setReading] = useState(false);
  const [installer, setInstaller] = useState(false);
  const [removing, setRemoving] = useState<SkillSurfaceItem>();
  const [removeBusy, setRemoveBusy] = useState(false);
  const selected = items.find((item) => item.name === selectedName);

  /** 取最新目录；所选页签被清空时回到「全部」并把原因并进提示。 */
  const reload = useCallback(
    async (message?: string): Promise<void> => {
      const [next, state] = await Promise.all([
        service.list(workspaceId),
        service.state(workspaceId).catch(() => ({ disabled: [], error: true })),
      ]);
      setStateError(state.error);
      setItems(next);
      const resolved = resolveTab(tab, next);
      const reset =
        resolved === tab ? '' : `「${SKILL_TAB_LABELS[tab]}」中已没有技能，已返回「全部」。`;
      if (resolved !== tab) {
        setTab(resolved);
      }
      if (message !== undefined || reset !== '') {
        setNotice({ kind: 'success', text: `${message ?? ''}${reset}` });
      }
    },
    [service, tab, workspaceId],
  );
  useEffect(() => {
    setLoading(true);
    void reload()
      .catch((error: unknown) => setNotice({ kind: 'error', text: messageOf(error) }))
      .finally(() => setLoading(false));
    // 仅随工作区重载；`reload` 随页签变化，不应因切页签重取目录。
  }, [service, workspaceId]);

  const tabs = useMemo(() => tabsOf(items), [items]);
  const visible = useMemo(() => visibleItems(items, tab, query), [items, tab, query]);
  const fail = (error: unknown): void => setNotice({ kind: 'error', text: messageOf(error) });

  const startConversation = (item: SkillSurfaceItem): void => {
    setSelectedName(undefined);
    void service.use(item.name).catch(fail);
  };

  const open = async (item: SkillSurfaceItem): Promise<void> => {
    setSelectedName(item.name);
    setBody('');
    setReading(true);
    try {
      setBody(await service.read(workspaceId, item.name));
    } catch (error) {
      setSelectedName(undefined);
      fail(error);
    } finally {
      setReading(false);
    }
  };
  const toggle = async (item: SkillSurfaceItem): Promise<void> => {
    const enabled = !isEnabled(item);
    try {
      await service.setEnabled(workspaceId, item.name, enabled);
      await reload(toggleNotice(item, enabled));
    } catch (error) {
      setNotice({
        kind: 'error',
        text: `未能保存启用状态：${trimmed(messageOf(error))}。请稍后重试；若持续失败，请检查本地存储空间。`,
      });
    }
  };
  const confirmRemove = async (): Promise<void> => {
    if (removing === undefined) {
      return;
    }
    setRemoveBusy(true);
    try {
      const remaining = await service.remove(workspaceId, removing.name);
      setSelectedName(undefined);
      setRemoving(undefined);
      await reload(removeNotice(removing, remaining));
    } catch (error) {
      setRemoving(undefined);
      fail(error);
    } finally {
      setRemoveBusy(false);
    }
  };
  return (
    <main className="skill-page">
      <header className="skill-toolbar">
        <Input
          allowClear
          aria-label="搜索技能"
          prefix={<MagnifyingGlass size={14} />}
          placeholder="搜索技能名称或说明"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <Button type="primary" onClick={() => setInstaller(true)}>
          安装技能
        </Button>
        {props.listing.workspaces.length < 2 ? null : (
          <Select
            aria-label="选择工作区"
            value={workspaceId}
            options={props.listing.workspaces.map((workspace) => ({
              value: workspace.id,
              label: workspace.name,
            }))}
            onChange={(nextId) => {
              void props.client.call('workspace.select', { workspaceId: nextId }).then(() => {
                setWorkspaceId(nextId);
              });
            }}
          />
        )}
      </header>
      {stateError ? (
        <Alert className="skill-notice" type="warning" showIcon title={STATE_ERROR_TEXT} />
      ) : null}
      {notice === undefined ? null : (
        <Alert
          className="skill-notice"
          type={notice.kind}
          showIcon
          closable
          title={notice.text}
          onClose={() => setNotice(undefined)}
        />
      )}
      {loading ? null : <SkillTabs tabs={tabs} active={tab} onChange={setTab} />}
      {loading ? (
        <div className="skill-state" aria-label="正在载入技能目录">
          <WaitSkeleton label="正在读取技能目录" />
        </div>
      ) : null}
      {!loading && visible.length === 0 ? (
        <Empty description="没有符合条件的技能。请调整搜索词或筛选条件。" />
      ) : null}
      {!loading && visible.length > 0 ? (
        <section aria-label="技能目录" className="skill-grid" role="list">
          {visible.map((item) => (
            <SkillCard
              key={item.name}
              item={item}
              service={service}
              workspaceId={workspaceId}
              onOpen={(one) => void open(one)}
              onUse={startConversation}
              onToggle={(one) => void toggle(one)}
              onRemove={setRemoving}
            />
          ))}
        </section>
      ) : null}
      <SkillDetail
        item={selected}
        body={body}
        busy={reading}
        onClose={() => setSelectedName(undefined)}
        onUse={() => selected !== undefined && startConversation(selected)}
        onToggle={() => selected !== undefined && void toggle(selected)}
        onRemove={() => setRemoving(selected)}
      />
      <SkillRemoveDialog
        item={removing}
        busy={removeBusy}
        onCancel={() => setRemoving(undefined)}
        onConfirm={() => void confirmRemove()}
      />
      <SkillInstaller
        open={installer}
        items={items}
        service={service}
        onClose={() => setInstaller(false)}
        onInstalled={(names) => {
          setInstaller(false);
          void reload(`已安装：${names.join('、')}`).catch(fail);
        }}
      />
    </main>
  );
}

async function renderSkillSurface(
  root: Root,
  client: PluginSurfaceClient,
  appearance: SkillSurfaceAppearance,
): Promise<void> {
  const listing = skillWorkspaceListingOf(await client.call('workspace.list'));
  if (listing === null) {
    throw new Error('当前工作区信息不可用。');
  }
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={appearance.scheme}
      typeSize={appearance.typeSize}
      button={{ autoInsertSpace: false }}
    >
      <SkillCatalog client={client} listing={listing} />
    </SurfaceConfigProvider>,
  );
}

export async function mountSkillSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  let ownedClient: PluginSurfaceClient | undefined;
  try {
    const client =
      providedClient ??
      (ownedClient = await connectPluginSurface('skills', { waitForThemeCommit: true }));
    const appearance = await surfaceAppearanceOf(client);
    if (ownedClient !== undefined) {
      paintSurfaceRoot(document.documentElement, appearance);
    }
    await renderSkillSurface(root, client, appearance);
    return () => {
      root.unmount();
      ownedClient?.close();
    };
  } catch (error) {
    root.unmount();
    ownedClient?.close();
    throw error;
  }
}

const element = document.querySelector<HTMLElement>('[data-plugin-standalone="skills"]');
if (element !== null) {
  void mountSkillSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '技能目录暂时无法打开。请检查插件状态后重试。';
  });
}
