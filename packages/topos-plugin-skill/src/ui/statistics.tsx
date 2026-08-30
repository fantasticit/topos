import { createUiAntdRoot as createUiReactRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiOwnerRegistrar } from '@topos/ui-extension';
import { rankOf, totalOf, type RankEntry } from '@topos/core/observability';
import styles from './statistics.module.css';
const owner = '@topos/plugin-skill';
export function countsOf(input: unknown, metric = 'invocations'): Readonly<Record<string, number>> {
  if (typeof input !== 'object' || input === null || !('statistics' in input)) {
    return {};
  }
  const stats = input.statistics as { plugins?: Record<string, Record<string, unknown>> };
  if (typeof stats !== 'object' || stats === null) {
    return {};
  }
  const raw = stats.plugins?.[owner]?.[metric];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0,
    ),
  );
}
const mount: UiMount = (container, initial, context) => {
  const root = createUiReactRoot(container, context.services.appearance);
  const update = (input: unknown): void => {
    const counts = countsOf(input);
    root.render(
      <RankCard
        group="skills"
        title={`技能 · 已探索 ${Object.keys(counts).length} 个，共 ${countTextOf(totalOf(counts))} 次`}
        entries={rankOf(counts)}
      />,
    );
  };
  update(initial);
  return { update, dispose: () => root.unmount() };
};
export function registerStatistics(registrar: UiOwnerRegistrar): void {
  registrar.register('panes.action', {
    id: `${owner}:statistics`,
    target: 'profile.statistics',
    order: 0,
    scope: 'root',
    mount,
  });
}
function RankCard(props: { group: string; title: string; entries: readonly RankEntry[] }) {
  const top = props.entries.slice(0, 8);
  const peak = top[0]?.count ?? 0;
  return (
    <div className={styles.rankCard} data-rank-group={props.group}>
      {/* 卡内小标题走 `subheading`：与段标题共用一个样式的话，整页就只剩一个层级。 */}
      <h4 className={styles.subheading}>{props.title}</h4>
      {top.length === 0 ? <p className={styles.empty}>还没有记录。</p> : null}
      {top.map((entry) => (
        <div
          key={entry.name}
          className={styles.rankRow}
          data-rank-item=""
          data-name={entry.name}
          data-value={String(entry.count)}
        >
          <span
            className={styles.rankBar}
            style={{ width: `${peak === 0 ? 0 : Math.round((entry.count / peak) * 100)}%` }}
          />
          <span className={styles.rankName}>{entry.name}</span>
          <span className={styles.rankCount}>{countTextOf(entry.count)}</span>
        </div>
      ))}
    </div>
  );
}

function countTextOf(value: number): string {
  if (value < 10_000) {
    return String(value);
  }
  if (value < 100_000_000) {
    return `${(value / 10_000).toFixed(1)} 万`;
  }
  return `${(value / 100_000_000).toFixed(2)} 亿`;
}
