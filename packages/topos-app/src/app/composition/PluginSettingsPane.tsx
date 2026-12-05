import { PluginPurposeSettings } from '@/features/models/index.js';
import { Button } from '@topos/ui/controls.js';
import { useState } from 'react';

import { type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import styles from '@/app/composition/plugin-settings-pane.module.css';

import { SettingsSurface } from './SettingsSurface.js';
type SurfaceHostProps = Parameters<typeof SettingsSurface>[0];

/** 设置弹窗里插件那一格要的平台口子：与插件页设置弹窗同一套，不认识任何插件。 */
export interface PluginSettingsPlatform {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: SurfaceHostProps['bridge'];
  readonly navigation?: SurfaceHostProps['navigation'];
  readonly workspace?: SurfaceHostProps['workspace'];
  readonly workspaces?: SurfaceHostProps['workspaces'];
  readonly onWorkspace?: SurfaceHostProps['onWorkspace'];
}

/**
 * 插件声明进设置弹窗的那一格（U16，design §23.13 方案 A）：右栏正文是 owner 的隔离界面，
 * 表头由平台画。界面打不开时换成三段式失败态并给「重试」，表头与左栏不变（A-04）。
 */
export function PluginSettingsPane(props: {
  readonly surface: PluginCatalogSurface;
  readonly platform: PluginSettingsPlatform;
  readonly visible?: boolean;
  /** 焦点在界面里按 Esc 且界面自己没认领时，收起承载它的设置弹窗。不给即拒收。 */
  readonly onDismiss?: (() => void) | undefined;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.surface} data-plugin-settings-pane={props.surface.id}>
      <PluginPurposeSettings
        pluginId={props.surface.pluginId}
        visible={props.visible !== false}
        onSaved={() => setAttempt((value) => value + 1)}
      />
      {failed ? (
        <SettingsFailure
          title={props.surface.title}
          onRetry={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        />
      ) : (
        <SettingsSurface
          key={attempt}
          active
          /* 设置弹窗带遮罩盖住工作栏：断连说明由界面自己这一处给出。 */
          coversWorkbar
          visible={props.visible !== false}
          surface={props.surface}
          appearance={props.platform.appearance}
          bridge={props.platform.bridge}
          navigation={props.platform.navigation}
          workspace={props.platform.workspace}
          workspaces={props.platform.workspaces}
          onWorkspace={props.platform.onWorkspace}
          onDismiss={
            props.onDismiss === undefined
              ? undefined
              : () => {
                  props.onDismiss?.();
                  return true;
                }
          }
          onFailure={() => {
            setFailed(true);
          }}
        />
      )}
    </div>
  );
}

function SettingsFailure(props: { title: string; onRetry: () => void }) {
  return (
    <section className={styles.failed} role="alert" data-plugin-settings-failed="true">
      <span className={styles.glyph} aria-hidden="true">
        !
      </span>
      <strong>{props.title}设置未能加载</strong>
      <p>
        插件页面没有完成加载，已保存的数据不受影响。请重试；仍然失败时，在「设置 ›
        诊断」导出诊断信息。
      </p>
      <Button data-plugin-settings-retry="true" onClick={props.onRetry}>
        重试
      </Button>
    </section>
  );
}
