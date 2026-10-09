import { Button, Card } from 'antd';
import { PuzzlePiece, Sliders } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';

import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogRow, PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import { RejectedCommands } from '@/features/capabilities/index.js';
import type { ShownRejection } from '@/features/capabilities/model/index.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { configurableCatalogPlugins, settingsSurfaceOf } from './plugin-command-placement.js';
import styles from './plugin-catalog-pane.module.css';

export interface CatalogSurfaceBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface SelectedSettings {
  readonly plugin: PluginCatalogRow;
  readonly surface: PluginCatalogSurface;
}

function statusOf(state: PluginCatalogRow['state']): string {
  if (state === 'active' || state === 'degraded') {
    return '可用';
  }
  if (state === 'disabled') {
    return '已停用';
  }
  return '需要处理';
}

/**
 * 「可配置的插件」一组：目录里带设置页面的插件，以及能力表不认识的插件。
 *
 * 提供方在这一组有卡的被拒命令挂进那张卡（design §23.6 S-PLUGIN-A2-02）；
 * 提供方哪一组都没有卡的落到组尾一张「未归属的命令」卡。两者都没有时整组不出现。
 */
export function PluginCatalogPane(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: CatalogSurfaceBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
  readonly knownPackageNames: readonly string[];
  /** 挂到各卡的被拒命令，键是插件 id。 */
  readonly commandRejections?: ReadonlyMap<string, readonly ShownRejection[]> | undefined;
  /** 提供方无卡可挂的被拒命令。 */
  readonly orphanRejections?: readonly ShownRejection[] | undefined;
}) {
  const [selected, setSelected] = useState<SelectedSettings | null>(null);
  const plugins = useMemo(
    () => configurableCatalogPlugins(props.catalog, props.knownPackageNames),
    [props.catalog, props.knownPackageNames],
  );
  const orphans = props.orphanRejections ?? [];
  if (plugins.length === 0 && orphans.length === 0) {
    return null;
  }
  return (
    <section className={styles.group} data-plugin-catalog-group="true">
      <header className={styles.groupHead}>
        <PuzzlePiece size={14} aria-hidden="true" />
        <strong>可配置的插件</strong>
        <span>以下插件提供单独的设置页面；启用与停用请在下方「内置插件」一组中操作</span>
      </header>
      <div className={styles.grid}>
        {plugins.map((plugin) => {
          const settings = settingsSurfaceOf(plugin);
          return (
            <Card key={plugin.id} className={styles.card ?? ''} data-catalog-plugin={plugin.id}>
              <div className={styles.heading}>
                <strong>{plugin.capability.title}</strong>
                <span data-plugin-state={plugin.state}>{statusOf(plugin.state)}</span>
              </div>
              <p>{plugin.capability.description}</p>
              <RejectedCommands items={props.commandRejections?.get(plugin.id) ?? []} />
              {settings === null || props.bridge === undefined ? null : (
                <Button
                  size="small"
                  icon={<Sliders size={14} />}
                  data-plugin-settings-open={plugin.id}
                  onClick={() => setSelected({ plugin, surface: settings })}
                >
                  打开设置
                </Button>
              )}
            </Card>
          );
        })}
        {orphans.length === 0 ? null : (
          <Card
            className={`${styles.card ?? ''} ${styles.orphan ?? ''}`}
            data-catalog-orphan="true"
          >
            <div className={styles.heading}>
              <strong>未归属的命令</strong>
            </div>
            <p>以下命令的提供方未能在当前插件目录中识别，因此无法归入某一张插件卡。</p>
            <RejectedCommands items={orphans} />
          </Card>
        )}
      </div>
      <AppModal
        open={selected !== null}
        footer={null}
        width="min(920px, calc(100vw - 48px))"
        destroyOnHidden
        title={selected === null ? '' : `${selected.plugin.capability.title}设置`}
        onCancel={() => setSelected(null)}
      >
        {selected === null ? null : (
          <PluginSurfaceHost
            active
            appearance={props.appearance}
            bridge={props.bridge}
            onDismiss={() => {
              setSelected(null);
              return true;
            }}
            surface={selected.surface}
          />
        )}
      </AppModal>
    </section>
  );
}
