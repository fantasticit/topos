import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Avatar, Badge, Button, Dropdown } from 'antd';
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
  onOpen: (id: string) => void;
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
  onOpen: (input: Readonly<Record<string, unknown>>) => void;
}) {
  const [data, setData] = useState<PluginSidebarSectionData | null>(null);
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
        <Button type="text" size="small" onClick={() => props.onOpen({})}>
          {props.surface.title}
        </Button>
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
      {failed ? (
        <Button type="text" onClick={() => setRetry((value) => value + 1)}>
          暂时无法读取，重试
        </Button>
      ) : null}
      {data?.items.map((item) => (
        <Button
          type="text"
          className={styles.item ?? ''}
          key={item.key}
          data-sidebar-item={item.key}
          data-selected={
            props.selected?.target === sectionTarget(props.surface) &&
            JSON.stringify(props.selected.input) === JSON.stringify(item.input)
          }
          onClick={() => props.onOpen(item.input)}
        >
          <span className={styles.avatars}>
            {item.avatar ? (
              <Avatar size={44} src={item.avatar} />
            ) : (
              (item.initials?.length ? item.initials : [item.title.slice(0, 1)])
                .slice(0, 2)
                .map((initial, index) => (
                  <Avatar size={item.initials && item.initials.length > 1 ? 30 : 48} key={index}>
                    {initial}
                  </Avatar>
                ))
            )}
          </span>
          <span className={styles.text}>
            <span className={styles.identity}>
              <strong>{item.title}</strong>
              {item.updatedAt === undefined ? null : <time>{relativeTime(item.updatedAt)}</time>}
            </span>
            <small>{item.summary}</small>
          </span>
          {item.unread ? <Badge count={item.unread} /> : null}
        </Button>
      ))}
      {data?.items.length === 0 && !data.actions.length ? (
        <p>尚无可用条目，请打开分区查看配置。</p>
      ) : null}
    </section>
  );
}

function relativeTime(at: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000));
  if (minutes < 1) {
    return '刚刚';
  }
  if (minutes < 60) {
    return `${minutes} 分钟`;
  }
  if (minutes < 1440) {
    return `${Math.floor(minutes / 60)} 小时`;
  }
  return `${Math.floor(minutes / 1440)} 天`;
}
