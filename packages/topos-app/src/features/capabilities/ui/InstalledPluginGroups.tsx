import type { ComponentProps } from 'react';
import { InstalledPluginCard } from './InstalledPluginCard.js';
import type { PluginCatalogRow } from '../model/plugin-catalog.js';
import styles from './plugin-management.module.css';

type CardProps = ComponentProps<typeof InstalledPluginCard>;
export function InstalledPluginGroups(
  props: Omit<CardProps, 'row' | 'onDetail' | 'rejections'> & {
    rows: readonly PluginCatalogRow[];
    query: string;
    rejections: ReadonlyMap<string, CardProps['rejections']>;
    onDetail(id: string): void;
  },
) {
  const managed = props.rows.filter(
    (row) =>
      row.source === 'local' ||
      (row.connection !== undefined && row.connection.kind !== 'none') ||
      props.capabilities.some(
        (block) => block.packageName === row.id && (block.needsConfig || block.blockedBy),
      ),
  );
  const bundled = props.rows.filter((row) => !managed.includes(row));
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
          onSetEnabled={props.onSetEnabled}
        />
      ))}
    </div>
  );
  return (
    <>
      {managed.length ? (
        <section className={styles.pluginGroup} aria-label="连接与本地安装">
          <h2>连接与本地安装</h2>
          {cards(managed)}
        </section>
      ) : null}
      {bundled.length ? (
        <details className={styles.pluginGroup} open={props.query.trim() ? true : undefined}>
          <summary>
            应用内置 <span>{bundled.length}</span>
          </summary>
          {cards(bundled)}
        </details>
      ) : null}
    </>
  );
}
