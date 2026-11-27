import { useState } from 'react';
import { Progress } from 'antd';
import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { UsagePage } from '../model/system-types.js';
import { formatCount, tokenTotal } from '../model/system-page.js';
import styles from './usage-history.module.css';

/** 历史投影来自同一查询快照，不能用当前页明细重算全量图表。 */
export function UsageHistoryOverview({ history }: { history: NonNullable<UsagePage['history']> }) {
  const [selected, setSelected] = useState<string>();
  const day = history.days.find((one) => one.day === selected) ?? history.days.at(-1);
  const maximum = Math.max(
    1,
    ...history.days.map((one) =>
      one.models.reduce((sum, model) => sum + (tokenTotal(model.tokens) ?? 0), 0),
    ),
  );
  return (
    <section className={styles.overview}>
      <SettingsGroup
        title="本机活动"
        description="仅包含保留的本机记录。未记录的日期不补为零，清理历史会影响统计。"
      >
        <SettingsRow title="连续活动" description={`最长连续 ${history.streak.longest} 天`}>
          {history.streak.current} 天
        </SettingsRow>
        {history.coverage.unknownRuns || history.coverage.unknownDates ? (
          <p role="status">
            {history.coverage.unknownRuns} 次运行缺少完整用量，{history.coverage.unknownDates}{' '}
            次运行缺少日期。
          </p>
        ) : null}
        {history.days.length ? (
          <div className={styles.days} aria-label="按日用量">
            {history.days.map((one) => {
              const total = one.models.reduce(
                (sum, model) => sum + (tokenTotal(model.tokens) ?? 0),
                0,
              );
              return (
                <ActionButton
                  key={one.day}
                  aria-pressed={one.day === day?.day}
                  onClick={() => setSelected(one.day)}
                >
                  <span>{one.day}</span>
                  <strong>{formatCount(one.models.length ? total : null)}</strong>
                  {one.models.length ? (
                    <Progress
                      percent={Math.round((total / maximum) * 100)}
                      showInfo={false}
                      strokeColor="currentColor"
                      size="small"
                    />
                  ) : null}
                </ActionButton>
              );
            })}
          </div>
        ) : (
          <p>暂无可按日期统计的记录。</p>
        )}
      </SettingsGroup>
      {day ? (
        <SettingsGroup title={`${day.day} · 模型与来源`}>
          {day.unknownRuns ? <p>{day.unknownRuns} 次运行的用量未知。</p> : null}
          {day.models.map((model) => (
            <SettingsRow
              key={JSON.stringify([model.sourceKey, model.model])}
              title={model.model ?? '模型未记录'}
              description={model.sourceTitle ?? '来源未记录'}
            >
              {formatCount(tokenTotal(model.tokens))} Token
            </SettingsRow>
          ))}
        </SettingsGroup>
      ) : null}
    </section>
  );
}
