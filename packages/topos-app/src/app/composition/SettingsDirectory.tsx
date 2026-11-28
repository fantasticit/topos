import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import {
  pluginSettingsPanesOf,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import { TaskArchiveSettings } from '@/features/storage/index.js';
import { createStoragePort, type StorageCall } from '@/features/storage/data/index.js';
import { useMemo } from 'react';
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
    <SettingsGroup title="插件设置" description="选择插件以管理其提供的设置。">
      {plugins.length === 0 ? (
        <p role="status">当前没有提供设置的插件。</p>
      ) : (
        plugins.map((plugin) => (
          <SettingsRow
            key={plugin.id}
            title={plugin.capability.title}
            description={plugin.capability.description}
          >
            {configurable.has(plugin.id) ? (
              <ActionButton onClick={() => props.configure(plugin.id)}>设置</ActionButton>
            ) : (
              <span role="status">已停用</span>
            )}
          </SettingsRow>
        ))
      )}
    </SettingsGroup>
  );
}

export function TaskSettingsDirectory(props: {
  readonly items: readonly SettingsNavItem[];
  readonly navigate: SettingsPageContext['navigate'];
  readonly call?: StorageCall | undefined;
  readonly visible: boolean;
}) {
  const port = useMemo(
    () => (props.call ? createStoragePort(props.call) : undefined),
    [props.call],
  );
  return (
    <>
      <TaskArchiveSettings port={port} visible={props.visible} />
      <SettingsGroup title="历史与提醒">
        {props.items
          .filter((item) => item.parent === 'task-management')
          .map((item) => (
            <SettingsRow key={item.key} title={item.title} description={item.description}>
              <ActionButton onClick={() => props.navigate(item.key)}>管理</ActionButton>
            </SettingsRow>
          ))}
      </SettingsGroup>
    </>
  );
}
