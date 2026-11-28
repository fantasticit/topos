import styles from './app-settings.module.css';
import { PluginCatalogIcon } from '@/features/capabilities/index.js';
import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import {
  pluginSettingsPanesOf,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import { TaskArchiveSettings } from '@/features/storage/index.js';
import { createStoragePort, type StorageCall } from '@/features/storage/data/index.js';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import type { SettingsPageContext } from './settings-registry.js';
import type { SettingsNavItem } from './settings-nav.js';

/** 只索引公开设置贡献；页面内容和保存行为仍归贡献者所有。 */
export function PluginSettingsDirectory(props: {
  readonly catalog: readonly PluginCatalogRow[];
  readonly configure: (pluginId: string) => void;
}) {
  const plugins = props.catalog.filter((plugin) =>
    plugin.surfaces.some(
      (surface) => surface.slot === 'settings' && surface.settingsPlacement !== 'diagnostics',
    ),
  );
  const configurable = new Set(
    pluginSettingsPanesOf(
      props.catalog.filter((plugin) => plugin.state === 'active' || plugin.state === 'degraded'),
    ).map((pane) => pane.surface.pluginId),
  );
  return (
    <div className={styles.pluginDirectory} data-wallpaper-surface>
      {plugins.length === 0 ? (
        <p role="status">当前没有提供设置的插件。</p>
      ) : (
        plugins.map((plugin) => (
          <SettingsRow
            key={plugin.id}
            title={
              <span className={styles.pluginIdentity}>
                <PluginCatalogIcon row={plugin} size={18} />
                {plugin.capability.title}
              </span>
            }
            description={plugin.capability.description.replace(/[。.!！?？]?$/, '。')}
          >
            {configurable.has(plugin.id) ? (
              <ActionButton onClick={() => props.configure(plugin.id)}>设置</ActionButton>
            ) : (
              <span role="status">已停用</span>
            )}
          </SettingsRow>
        ))
      )}
    </div>
  );
}

interface TaskDirectoryProps {
  readonly items: readonly SettingsNavItem[];
  readonly navigate: SettingsPageContext['navigate'];
  readonly call?: StorageCall | undefined;
  readonly connectionKey?: object | undefined;
  readonly visible: boolean;
}
type TaskDirectorySource = Omit<TaskDirectoryProps, 'navigate' | 'visible'>;
const TaskDirectoryContext = createContext<TaskDirectorySource>({ items: [] });
export function TaskSettingsProvider(props: { value: TaskDirectorySource; children: ReactNode }) {
  return (
    <TaskDirectoryContext.Provider value={props.value}>
      {props.children}
    </TaskDirectoryContext.Provider>
  );
}
/** 稳定的页面类型保留读取与未保存状态，实时输入由上下文提供。 */
export function TaskSettingsPage(context: SettingsPageContext) {
  const source = useContext(TaskDirectoryContext);
  return (
    <TaskSettingsDirectory {...source} navigate={context.navigate} visible={context.visible} />
  );
}
export function TaskSettingsDirectory(props: TaskDirectoryProps) {
  const latest = useRef(props.call);
  useLayoutEffect(() => {
    latest.current = props.call;
  }, [props.call]);
  const connected = props.call !== undefined;
  const port = useMemo(
    () =>
      connected
        ? createStoragePort((method, params) => {
            if (!latest.current) {
              return Promise.reject(new Error('后台服务尚未连接。'));
            }
            return latest.current(method, params);
          }, props.connectionKey)
        : undefined,
    [connected, props.connectionKey],
  );
  return (
    <>
      <TaskArchiveSettings port={port} visible={props.visible} />
      <SettingsGroup title="历史与提醒">
        {props.items
          .filter((item) => item.parent === 'task-management')
          .map((item) => (
            <SettingsRow
              key={item.key}
              title={item.title}
              description={item.description?.replace(/[。.!！?？]?$/, '。')}
            >
              <ActionButton onClick={() => props.navigate(item.key)}>
                {taskActionOf(item.key)}
              </ActionButton>
            </SettingsRow>
          ))}
      </SettingsGroup>
    </>
  );
}

function taskActionOf(key: string): string {
  if (key === 'task-import') {
    return '导入…';
  }
  return key === 'task-island' ? '打开' : '查看';
}
