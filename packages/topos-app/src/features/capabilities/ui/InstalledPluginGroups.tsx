import type { ComponentProps } from 'react';
import { InstalledPluginCard } from './InstalledPluginCard.js';
import type { PluginCatalogRow } from '../model/plugin-catalog.js';
import styles from './plugin-management.module.css';

type CardProps = ComponentProps<typeof InstalledPluginCard>;
export function InstalledPluginGroups(
  props: Omit<CardProps, 'row' | 'onDetail' | 'onConfigure' | 'rejections'> & {
    rows: readonly PluginCatalogRow[];
    query: string;
    rejections: ReadonlyMap<string, CardProps['rejections']>;
    onDetail(id: string): void;
    onConfigure?: ((id: string) => (() => void) | undefined) | undefined;
  },
) {
  const managed = props.rows.filter(
    (row) =>
      (row.connection !== undefined && row.connection.kind !== 'none') ||
      props.capabilities.some(
        (block) => block.packageName === row.id && (block.needsConfig || block.blockedBy),
      ),
  );
  const local = props.rows.filter((row) => row.source === 'local' && !managed.includes(row));
  const bundled = props.rows.filter((row) => !managed.includes(row) && !local.includes(row));
  const cards = (rows: readonly PluginCatalogRow[]) => (
    <div className={styles.cards}>
      {rows.map((row) => (
        <InstalledPluginCard
          key={row.id}
          row={row}
          bridge={props.bridge}
          capabilities={props.capabilities}
          rejections={props.rejections.get(row.id) ?? []}
          onDetail={() => props.onDetail(row.id)}
          onConfigure={props.onConfigure?.(row.id)}
          onSetEnabled={props.onSetEnabled}
        />
      ))}
    </div>
  );
  return (
    <>
      {managed.length ? (
        <section className={styles.pluginGroup} aria-label="需要连接与配置">
          <h2>需要连接与配置</h2>
          {cards(managed)}
        </section>
      ) : null}
      {local.length ? (
        <section className={styles.pluginGroup} aria-label="本地安装">
          <h2>本地安装</h2>
          {cards(local)}
        </section>
      ) : null}
      {bundled.length ? (
        <section className={styles.pluginGroup} aria-label="应用内置">
          <h2>
            应用内置 <span>{bundled.length}</span>
          </h2>
          {cards(bundled)}
        </section>
      ) : null}
    </>
  );
}
