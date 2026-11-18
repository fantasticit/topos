import { Button } from '@topos/ui/controls.js';
import { useEffect, useRef, useState, type ComponentProps } from 'react';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginConfigEntry } from '@/features/capabilities/data/index.js';
import { PluginModelSection } from '@/features/capabilities/index.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import styles from './plugin-config-page.module.css';

type HostProps = Omit<
  ComponentProps<typeof PluginSurfaceHost>,
  'surface' | 'active' | 'visible' | 'onDismiss' | 'onFailure'
>;

/**
 * 插件页里的配置二级页（topos-plugin-config-subpage 裁决 2、3、5）：
 * `[平台「模型」一节（仅有模型槽）] + [插件自己的 settings 界面（仅有声明）]`，模型在前。
 *
 * 不弹窗：它就是插件页正文的一个状态。返回由工作栏的返回按钮、面包屑与侧栏负责，本组件不画标题
 * （页标题只有工作栏一个主人）。插件界面经 `PluginSurfaceHost` 挂载，embedded 与 isolated 同一条路径。
 *
 * **Esc 不返回**：界面里的 Esc 先属于输入框与插件自己的弹层。界面经 `surface.dismiss` 请求收起时，
 * 这里明确回答「没有可收的浮层」，不借机把用户踢回列表而丢掉编辑。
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
    <section
      ref={root}
      tabIndex={-1}
      className={styles.page}
      aria-label={`${entry.title}配置`}
      data-plugin-config-page={entry.pluginId}
    >
      {entry.models.length === 0 ? null : (
        <PluginModelSection
          key={entry.pluginId}
          pluginId={entry.pluginId}
          slots={entry.models}
          models={props.models}
          onSetModel={props.onSetModel}
        />
      )}
      {entry.settings === null ? null : (
        <div className={styles.surface} data-plugin-config-surface="true">
          {entry.active ? (
            <ConfigSurface surface={entry.settings} host={props.host} visible={visible} />
          ) : (
            <p className={styles.state} role="status" data-plugin-config-state="inactive">
              启用该插件后才能配置。
            </p>
          )}
        </div>
      )}
    </section>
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
        <Button
          data-plugin-config-retry="true"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          重试
        </Button>
      </div>
    );
  }
  return (
    <PluginSurfaceHost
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
