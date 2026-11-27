import { useEffect, useRef, useState, type ComponentProps } from 'react';

import type { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import { SettingsSurface } from './SettingsSurface.js';
import type { PluginConfigEntry } from '@/features/capabilities/data/index.js';
import { PluginModelSection } from '@/features/capabilities/index.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import styles from './plugin-config-page.module.css';
import { PluginSettingsShell } from './PluginSettingsShell.js';
import { ActionButton, SettingsGroup } from '@topos/ui/v6.js';

type HostProps = Omit<
  ComponentProps<typeof PluginSurfaceHost>,
  'surface' | 'active' | 'visible' | 'onDismiss' | 'onFailure'
>;

/**
 * 平台通过注册页承载模型槽与插件声明的设置界面，沿用相同的公开界面宿主。
 * 设置壳负责栏目、返回与最上层 Esc；隐藏时保留输入并暂停插件活动。
 */
export function PluginConfigPage(props: {
  readonly entry: PluginConfigEntry;
  readonly models: readonly ListedModel[];
  readonly onSetModel?:
    | ((pluginId: string, key: string, profileId: string | null) => boolean | Promise<boolean>)
    | undefined;
  readonly host: HostProps;
  /** 由保留层隐藏时为假：界面保留会话与状态，但暂停活动；重新显示时焦点回到页首。 */
  readonly visible?: boolean | undefined;
  readonly onBack?: (() => void) | undefined;
}) {
  const { entry } = props;
  const visible = props.visible !== false;
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (visible) {
      root.current?.focus();
    }
  }, [entry.pluginId, visible]);
  return (
    <PluginSettingsShell
      title={entry.settings?.title ?? entry.title}
      visible={visible}
      onBack={props.onBack}
    >
      <section
        ref={root}
        tabIndex={-1}
        className={styles.page}
        aria-label={`${entry.title}配置`}
        data-plugin-config-page={entry.pluginId}
      >
        {entry.models.length === 0 ? null : (
          <SettingsGroup title="模型配置">
            <PluginModelSection
              key={entry.pluginId}
              pluginId={entry.pluginId}
              slots={entry.models}
              models={props.models}
              onSetModel={props.onSetModel}
            />
          </SettingsGroup>
        )}
        {[
          ...(entry.settings === null ? [] : [entry.settings]),
          ...(entry.additionalSettings ?? []),
        ].map((surface) => (
          <section key={surface.id} className={styles.surface} data-plugin-config-surface="true">
            {surface.id === entry.settings?.id ? null : <h2>{surface.title}</h2>}
            {entry.active ? (
              <ConfigSurface surface={surface} host={props.host} visible={visible} />
            ) : (
              <p className={styles.state} role="status" data-plugin-config-state="inactive">
                启用该插件后才能配置。
              </p>
            )}
          </section>
        ))}
      </section>
    </PluginSettingsShell>
  );
}

function ConfigSurface(props: {
  readonly surface: NonNullable<PluginConfigEntry['settings']>;
  readonly host: HostProps;
  readonly visible: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className={styles.state} role="alert" data-plugin-config-state="failed">
        <p>插件配置界面未能打开。请重试；仍不能打开时，返回插件列表检查该插件的状态。</p>
        <ActionButton
          data-plugin-config-retry="true"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          重试
        </ActionButton>
      </div>
    );
  }
  return (
    <SettingsSurface
      key={attempt}
      {...props.host}
      active
      visible={props.visible}
      surface={props.surface}
      onDismiss={() => false}
      onFailure={() => setFailed(true)}
    />
  );
}
