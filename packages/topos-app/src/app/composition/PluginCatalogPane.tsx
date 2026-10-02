import { Button, Card } from 'antd';
import { PuzzlePiece, Sliders } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';

import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogRow, PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import styles from './plugin-catalog-pane.module.css';

export interface CatalogSurfaceBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface SelectedSettings {
  readonly plugin: PluginCatalogRow;
  readonly surface: PluginCatalogSurface;
}

function settingsOf(plugin: PluginCatalogRow): PluginCatalogSurface | null {
  return (
    plugin.surfaces.find(
      (surface) => surface.slot === 'settings' && surface.settingsPlacement !== 'diagnostics',
    ) ?? null
  );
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

/** 目录里新增但旧能力表完全不认识的插件，也必须在管理页有位置。 */
export function PluginCatalogPane(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: CatalogSurfaceBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
  readonly knownPackageNames: readonly string[];
}) {
  const [selected, setSelected] = useState<SelectedSettings | null>(null);
  const plugins = useMemo(() => {
    const known = new Set(props.knownPackageNames);
    return props.catalog.filter((plugin) => !known.has(plugin.id) || settingsOf(plugin) !== null);
  }, [props.catalog, props.knownPackageNames]);
  if (plugins.length === 0) {
    return null;
  }
  return (
    <section className={styles.group} data-plugin-catalog-group="true">
      <header className={styles.groupHead}>
        <PuzzlePiece size={14} aria-hidden="true" />
        <strong>已安装插件</strong>
        <span>由插件目录提供，无需应用内注册</span>
      </header>
      <div className={styles.grid}>
        {plugins.map((plugin) => {
          const settings = settingsOf(plugin);
          return (
            <Card key={plugin.id} className={styles.card ?? ''} data-catalog-plugin={plugin.id}>
              <div className={styles.heading}>
                <strong>{plugin.capability.title}</strong>
                <span data-plugin-state={plugin.state}>{statusOf(plugin.state)}</span>
              </div>
              <p>{plugin.capability.description}</p>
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
            surface={selected.surface}
          />
        )}
      </AppModal>
    </section>
  );
}
