import { Puzzle as PuzzlePiece, CircleAlert as WarningCircle } from '@topos/ui/icons.js';
import { CollectionShell } from '@topos/ui/shared/ui/CollectionShell.js';
import { useMemo, useState } from 'react';

import type { PluginCatalogRow, PluginConfigEntry } from '@/features/capabilities/data/index.js';
import { PluginConfigButton, RejectedCommands } from '@/features/capabilities/index.js';
import type { ShownRejection } from '@/features/capabilities/model/index.js';
import { configurableCatalogPlugins } from './plugin-command-placement.js';
import styles from './plugin-catalog-pane.module.css';

function statusOf(state: PluginCatalogRow['state']): string | null {
  if (state === 'active') {
    return null;
  }
  if (state === 'degraded') {
    return '部分可用';
  }
  if (state === 'disabled') {
    return '已停用';
  }
  return '需要处理';
}

/**
 * 「可配置的插件」一组：只收能力表不认识的目录插件。能力表认识的插件在「插件状态」一组有卡，
 * 配置入口也在那张卡上——同一插件不在两组各出一张卡。
 * 有配置入口的卡行末摆唯一的「配置」，点击进入配置二级页；没有的照常占一行、不摆按钮。
 *
 * 提供方在这一组有卡的被拒命令挂进那张卡（design §23.6 S-PLUGIN-A2-02）；
 * 提供方哪一组都没有卡的落到组尾一张「未归属的命令」卡。两者都没有时整组不出现。
 */
export function PluginCatalogPane(props: {
  readonly catalog: readonly PluginCatalogRow[];
  readonly knownPackageNames: readonly string[];
  /** 有配置入口的插件，键是插件 id。 */
  readonly configEntries?: ReadonlyMap<string, PluginConfigEntry> | undefined;
  readonly onOpenConfig?: ((pluginId: string) => void) | undefined;
  /** 挂到各卡的被拒命令，键是插件 id。 */
  readonly commandRejections?: ReadonlyMap<string, readonly ShownRejection[]> | undefined;
  /** 提供方无卡可挂的被拒命令。 */
  readonly orphanRejections?: readonly ShownRejection[] | undefined;
}) {
  const [query, setQuery] = useState('');
  const plugins = useMemo(
    () => configurableCatalogPlugins(props.catalog, props.knownPackageNames),
    [props.catalog, props.knownPackageNames],
  );
  const matched = plugins.filter((plugin) =>
    `${plugin.capability.title} ${plugin.capability.description}`
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()),
  );
  const orphans = props.orphanRejections ?? [];
  if (plugins.length === 0 && orphans.length === 0) {
    return null;
  }
  return (
    <section className={styles.group} data-plugin-catalog-group="true">
      <CollectionShell
        title="可配置的插件"
        description="可在此查看和配置插件。如需启停，请查看下方「插件状态」。"
        query={query}
        onQuery={setQuery}
        layout="rows"
        status={matched.length === 0 && query !== '' ? 'no-results' : 'ready'}
      >
        <div className={styles.list} role="list" data-plugin-catalog-list="true">
          {matched.map((plugin) => {
            const entry = props.configEntries?.get(plugin.id);
            const status = statusOf(plugin.state);
            return (
              <article
                key={plugin.id}
                className={styles.row}
                role="listitem"
                data-catalog-plugin={plugin.id}
              >
                <span className={styles.icon} aria-hidden="true">
                  <PuzzlePiece size={20} />
                </span>
                <div className={styles.content}>
                  <div className={styles.heading}>
                    <strong>{plugin.capability.title}</strong>
                    {status === null ? null : (
                      <span data-plugin-state={plugin.state}>{status}</span>
                    )}
                  </div>
                  <p>{plugin.capability.description}</p>
                  <RejectedCommands items={props.commandRejections?.get(plugin.id) ?? []} />
                </div>
                {entry === undefined || props.onOpenConfig === undefined ? null : (
                  <PluginConfigButton entry={entry} onOpen={props.onOpenConfig} />
                )}
              </article>
            );
          })}
          {orphans.length === 0 ? null : (
            <article className={styles.row} role="listitem" data-catalog-orphan="true">
              <span className={styles.orphanIcon} aria-hidden="true">
                <WarningCircle size={20} />
              </span>
              <div className={styles.content}>
                <div className={styles.heading}>
                  <strong>未归属的命令</strong>
                </div>
                <p>以下命令的提供方未能在当前插件目录中识别，因此无法归入某一插件。</p>
                <RejectedCommands items={orphans} />
              </div>
            </article>
          )}
        </div>
      </CollectionShell>
    </section>
  );
}
