import { SurfaceDrawer } from './SurfaceDrawer.js';
import { SidebarSectionItem } from './SidebarSectionItem.js';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Dropdown } from 'antd';
import { Ellipsis, Plus } from '@topos/ui/icons.js';
import { parseSidebarSection, type PluginSidebarSectionData } from '@topos/plugin-contract';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
  type PluginCatalogSurface,
} from '@/features/capabilities/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import {
  ShellContributionsProvider,
  useShellContributions,
} from '@/app/shell/shell-contributions.js';
import styles from './sidebar-sections.module.css';

interface Selection {
  target: string;
  workspaceId: string;
  input: Readonly<Record<string, unknown>>;
  revision: number;
}
const RouteInput = createContext<{ scope: string; selections: Record<string, Selection> }>({
  scope: '',
  selections: {},
});
const selectionKey = (scope: string, target: string) => JSON.stringify([scope, target]);
export const sectionTarget = (surface: Pick<PluginCatalogSurface, 'pluginId' | 'id'>) =>
  JSON.stringify([surface.pluginId, surface.id]);
export function useSidebarRouteInput(surface: PluginCatalogSurface, workspaceId?: string) {
  const context = useContext(RouteInput);
  return (
    context.selections[selectionKey(workspaceId ?? context.scope, sectionTarget(surface))] ?? null
  );
}
export function SidebarSectionsProvider(props: {
  catalog: readonly PluginCatalogRow[];
  bridge: HostBridge | undefined;
  workspaceId: string;
  sessionId?: string | null | undefined;
  onOpen: (id: string) => void;
  onOpenSession?: ((sessionId: string) => Promise<void>) | undefined;
  children: ReactNode;
}) {
  const contributions = useShellContributions();
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const sequence = useRef(0);
  const scope = props.workspaceId;
  const selection =
    Object.values(selections)
      .filter((one) => one.workspaceId === scope)
      .sort((a, b) => b.revision - a.revision)[0] ?? null;
  const surfaces = activeCatalogSurfaces(props.catalog, 'route')
    .filter((one) => one.sidebarSection !== undefined)
    .sort(
      (a, b) =>
        a.sidebarSection!.order - b.sidebarSection!.order ||
        sectionTarget(a).localeCompare(sectionTarget(b)),
    );
  return (
    <RouteInput.Provider value={{ scope, selections }}>
      <ShellContributionsProvider
        value={{
          ...contributions,
          beforeTasks: (
            <>
              {contributions.beforeTasks}
              {surfaces.map((surface) => (
                <SidebarSection
                  key={`${scope}:${sectionTarget(surface)}`}
                  surface={surface}
                  bridge={props.bridge}
                  workspaceId={scope}
                  selected={selection}
                  sessionId={props.sessionId}
                  onOpenSession={props.onOpenSession}
                  onOpen={(input) => {
                    const next = {
                      target: sectionTarget(surface),
                      workspaceId: scope,
                      input,
                      revision: ++sequence.current,
                    };
                    setSelections((current) => ({
                      ...current,
                      [selectionKey(scope, next.target)]: next,
                    }));
                    props.onOpen(surface.id);
                  }}
                />
              ))}
            </>
          ),
        }}
      >
        {props.children}
      </ShellContributionsProvider>
    </RouteInput.Provider>
  );
}
function SidebarSection(props: {
  surface: PluginCatalogSurface;
  bridge: HostBridge | undefined;
  workspaceId: string;
  selected: Selection | null;
  sessionId?: string | null | undefined;
  onOpen: (input: Readonly<Record<string, unknown>>) => void;
  onOpenSession?: ((sessionId: string) => Promise<void>) | undefined;
}) {
  const [drawer, setDrawer] = useState<{
    input: Readonly<Record<string, unknown>>;
    title: string;
  }>();
  const [data, setData] = useState<PluginSidebarSectionData | null>(null);
  const [openError, setOpenError] = useState<{ id: string; message: string }>();
  const [opening, setOpening] = useState<string>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const openSession = async (id: string) => {
    setOpening(id);
    setOpenError(undefined);
    try {
      const item = data?.items.find((one) => one.sessionId === id);
      let target = id;
      if (item?.openSession) {
        if (!props.bridge) {
          throw new Error('后台服务尚未连接。');
        }
        const result = (await props.bridge.call('plugin.call', {
          pluginId: props.surface.pluginId,
          method: item.openSession.method,
          params: { ...item.openSession.input, workspaceId: props.workspaceId },
        })) as { sessionId?: unknown };
        if (typeof result?.sessionId !== 'string' || !result.sessionId) {
          throw new Error('目标对话不可用。');
        }
        target = result.sessionId;
      }
      if (mounted.current) {
        await props.onOpenSession?.(target);
      }
    } catch (reason) {
      if (!mounted.current || (reason instanceof DOMException && reason.name === 'AbortError')) {
        return;
      }
      setOpenError({
        id,
        message: reason instanceof Error ? reason.message : '对话无法打开，请重试。',
      });
    } finally {
      if (mounted.current) {
        setOpening(undefined);
      }
    }
  };
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        if (props.bridge === undefined || !props.workspaceId) {
          return;
        }
        const value = await props.bridge.call('plugin.call', {
          pluginId: props.surface.pluginId,
          method: props.surface.sidebarSection!.method,
          params: { workspaceId: props.workspaceId },
        });
        const parsed = parseSidebarSection(value);
        if (parsed === null) {
          throw new Error();
        }
        if (current) {
          setData(parsed);
          setFailed(false);
        }
      } catch {
        if (current) {
          setFailed(true);
        }
      } finally {
        if (current) {
          timer = setTimeout(() => void read(), 3000);
        }
      }
    };
    void read();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [props.bridge, props.workspaceId, props.surface, retry]);
  return (
    <section
      className={styles.section}
      aria-label={props.surface.title}
      data-sidebar-section={props.surface.id}
    >
      <header>
        <span className={styles.sectionTitle}>{props.surface.title}</span>
        <div className={styles.actions}>
          {data?.actions[0] ? (
            <Button
              type="text"
              size="small"
              aria-label={data.actions[0].title}
              data-sidebar-primary-action={data.actions[0].key}
              icon={<Plus size={13} />}
              onClick={() => props.onOpen(data.actions[0]!.input)}
            />
          ) : null}
          {data && data.actions.length > 1 ? (
            <Dropdown
              trigger={['click']}
              menu={{
                items: data.actions.slice(1).map((one) => ({ key: one.key, label: one.title })),
                onClick: ({ key }) => {
                  const action = data.actions.find((one) => one.key === key);
                  if (action) {
                    props.onOpen(action.input);
                  }
                },
              }}
            >
              <Button
                type="text"
                size="small"
                aria-label="分区操作"
                icon={<Ellipsis size={13} />}
              />
            </Dropdown>
          ) : null}
        </div>
      </header>
      {props.workspaceId ? null : <p>请先选择工作区</p>}
      {failed && !data?.items.length ? (
        <Button type="text" onClick={() => setRetry((value) => value + 1)}>
          暂时无法读取，重试
        </Button>
      ) : null}
      {data?.items.map((item) => (
        <SidebarSectionItem
          key={item.key}
          item={item}
          error={
            (openError?.id === item.sessionId ? openError?.message : undefined) ??
            (failed ? '暂时无法更新，请重试。' : undefined)
          }
          onRetry={() => {
            if (openError?.id === item.sessionId && item.sessionId) {
              void openSession(item.sessionId);
            } else {
              setRetry((value) => value + 1);
            }
          }}
          selected={
            item.sessionId
              ? props.sessionId === item.sessionId
              : props.selected?.target === sectionTarget(props.surface) &&
                JSON.stringify(props.selected.input) === JSON.stringify(item.input)
          }
          onAction={(action) => {
            if (action.presentation === 'drawer') {
              setDrawer(action);
            } else {
              props.onOpen(action.input);
            }
          }}
          disabled={opening !== undefined && opening === item.sessionId}
          onOpen={(input) => {
            if (item.sessionId && props.onOpenSession) {
              void openSession(item.sessionId);
            } else {
              props.onOpen(input);
            }
          }}
        />
      ))}
      {drawer ? (
        <SurfaceDrawer
          surface={props.surface}
          title={drawer.title}
          input={drawer.input}
          bridge={props.bridge}
          workspaceId={props.workspaceId}
          open
          onClose={() => setDrawer(undefined)}
        />
      ) : null}
      {data?.items.length === 0 && !data.actions.length ? (
        <p>尚无可用条目，请打开分区查看配置。</p>
      ) : null}
    </section>
  );
}
