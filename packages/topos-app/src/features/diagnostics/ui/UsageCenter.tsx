import { ProviderSourceLogo } from '@/features/models/index.js';
import { UsageHistoryOverview } from './UsageHistoryOverview.js';
import { ProfileCenter } from './ProfileCenter.js';
import { useState } from 'react';
import {
  ActionButton,
  ChoiceStrip,
  CollectionShell,
  SelectField,
  SettingsGroup,
  SettingsRow,
} from '@topos/ui/v6.js';
import { useSystemSettings } from '../application/system-context.js';
import { useSystemResource } from '../application/use-system-resource.js';
import type { DownloadSnapshot, UsageHistoryRow, UsagePage } from '../model/system-types.js';
import {
  collectionStatus,
  formatCount,
  tokenTotal,
  type SystemPageProps,
} from '../model/system-page.js';
import { Notice, ResourceState, SystemDialog } from './SystemPrimitives.js';
import styles from './system-settings.module.css';
import { UsageTaskFilter } from './UsageTaskFilter.js';

export function UsageCenter(props: SystemPageProps) {
  const access = useSystemSettings();
  const section = ['details', 'history'].includes(props.section ?? '') ? props.section : 'overview';
  const [range, setRange] = useState('30d');
  const [source, setSource] = useState('');
  const [model, setModel] = useState('');
  const [scope, setScope] = useState<{ workspaceId?: string; sessionId?: string }>({});
  const [query, setQuery] = useState('');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [detail, setDetail] = useState<UsageHistoryRow>();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const cursor = cursors.at(-1);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const state = useSystemResource<UsagePage>(
    'usage.query',
    {
      range,
      timeZone,
      pageSize: 50,
      ...scope,
      ...(source ? { sourceKey: source } : {}),
      ...(model ? { modelKey: model } : {}),
      ...(cursor ? { cursor } : {}),
    },
    props.visible,
  );
  const data = state.data;
  const presented = (data?.rows ?? []).map((row) => ({
    ...row,
    title:
      access.tasks.find(
        (task) => task.workspaceId === row.workspaceId && task.sessionId === row.sessionId,
      )?.title ?? row.title,
  }));
  const rows = presented.filter((row) =>
    [row.title, row.model, row.source.title]
      .join(' ')
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()),
  );
  const models = [...new Set((data?.rows ?? []).flatMap((row) => (row.model ? [row.model] : [])))];
  const change = (set: (value: string) => void, value: string) => {
    set(value);
    setCursors([undefined]);
  };
  const download = async () => {
    if (!data || !access.port) {
      return;
    }
    setExporting(true);
    setError('');
    try {
      await access.port.download(
        await access.port.request<DownloadSnapshot>('usage.export-preview', {
          snapshotId: data.snapshotId,
        }),
      );
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
        setError('导出未完成。请刷新记录后重试。');
      }
    } finally {
      setExporting(false);
    }
  };
  return (
    <div className={styles.page}>
      <div data-settings-page-tabs>
        <ChoiceStrip
          kind="tabs"
          label="使用情况分区"
          value={section ?? 'overview'}
          items={[
            { id: 'overview', label: '概览' },
            { id: 'details', label: '明细' },
            { id: 'history', label: '历史' },
          ]}
          onChange={(next) => props.navigate('usage', next)}
        />
      </div>
      <section
        hidden={section !== 'overview'}
        data-settings-section="overview"
        data-settings-scroll-behavior="preserve"
        tabIndex={-1}
      >
        {access.loadStats === undefined ? (
          <p className={styles.hint}>使用概览当前不可用。</p>
        ) : (
          <ProfileCenter onLoad={access.loadStats} />
        )}
      </section>
      <section
        hidden={section !== 'details'}
        data-settings-section="details"
        data-settings-scroll-behavior="preserve"
        tabIndex={-1}
        className={styles.page}
      >
        <div className={styles.filters}>
          <UsageTaskFilter
            onChange={(next) => {
              setScope(next);
              setCursors([undefined]);
            }}
          />
          <SelectField
            label="统计时间"
            value={range}
            onChange={(event) => change(setRange, event.target.value)}
          >
            <option value="7d">最近7天</option>
            <option value="30d">最近30天</option>
            <option value="today">今天</option>
            <option value="all">全部保留记录</option>
          </SelectField>
          <SelectField
            label="模型来源"
            value={source}
            onChange={(event) => change(setSource, event.target.value)}
          >
            <option value="">全部来源</option>
            {access.sources.map((one) => (
              <option key={one.id} value={one.id}>
                {one.displayName}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="模型"
            value={model}
            onChange={(event) => change(setModel, event.target.value)}
          >
            <option value="">全部模型</option>
            {[...new Set([...models, ...(model ? [model] : [])])].map((one) => (
              <option key={one}>{one}</option>
            ))}
          </SelectField>
          <ActionButton onClick={() => void state.reload()} loading={state.loading}>
            刷新
          </ActionButton>
        </div>
        <ResourceState {...state} retry={() => void state.reload()} />
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        {data ? <UsageSummary data={data} /> : null}
      </section>
      <section
        hidden={section !== 'history'}
        data-settings-section="history"
        data-settings-scroll-behavior="preserve"
        tabIndex={-1}
      >
        {data?.history ? (
          <UsageHistoryOverview
            history={{
              ...data.history,
              days: data.history.days.map((day) => ({
                ...day,
                models: day.models.map((model) => ({
                  ...model,
                  sourceTitle: access.sources.find((one) => one.id === model.sourceKey)
                    ?.displayName,
                })),
              })),
            }}
          />
        ) : null}
        {
          <CollectionShell
            title="本机记录"
            query={query}
            onQuery={setQuery}
            layout="rows"
            description="搜索仅作用于当前页。导出包含当前筛选的全部记录。"
            status={collectionStatus(state.loading, state.error, data?.rows.length, rows.length)}
            empty={{
              title: '暂无用量记录',
              description: '完成一次模型请求后，可在这里核对本机保留的用量。',
            }}
            error={{ message: state.error, retry: () => void state.reload() }}
            actions={
              <ActionButton
                loading={exporting}
                disabled={
                  !data || state.loading || (data.totals.runs === 0 && data.rows.length === 0)
                }
                onClick={() => void download()}
              >
                导出CSV
              </ActionButton>
            }
          >
            <UsageTable rows={rows} onDetail={setDetail} />
            <div className={styles.actions}>
              <ActionButton
                disabled={cursors.length === 1 || state.loading}
                onClick={() => setCursors((old) => old.slice(0, -1))}
              >
                上一页
              </ActionButton>
              <ActionButton
                disabled={!data?.nextCursor || state.loading}
                onClick={() => {
                  if (data?.nextCursor) {
                    setCursors((old) => [...old, data.nextCursor!]);
                  }
                }}
              >
                下一页
              </ActionButton>
            </div>
          </CollectionShell>
        }
      </section>
      {data?.issues.length ? (
        <Notice>
          部分记录缺少来源、日期或完整用量。统计仅按已记录数值计算，不能视为完整计量；清理历史后总量可能减少。
        </Notice>
      ) : null}
      <p className={styles.hint}>
        仅统计本机保留记录，不包含金额、预算或远程额度。
        {data ? ` 更新于 ${new Date(data.generatedAt).toLocaleString()}。` : ''}
      </p>
      {props.visible && detail ? (
        <UsageDetail row={detail} close={() => setDetail(undefined)} />
      ) : null}
    </div>
  );
}
function UsageSummary({ data }: { data: UsagePage }) {
  const has = data.totals.runs > 0;
  const total = tokenTotal(data.totals) ?? 0;
  const metrics = [
    ['输入token', data.totals.inputTokens],
    ['输出token', data.totals.outputTokens],
    ['缓存读取', data.totals.cacheReadTokens],
    ['缓存写入', data.totals.cacheWriteTokens],
  ] as const;
  return (
    <>
      <div className={styles.metrics}>
        {metrics.map(([label, value]) => (
          <div className={styles.metric} key={label}>
            <span>{label}</span>
            <strong>{formatCount(has ? value : null)}</strong>
          </div>
        ))}
      </div>
      <section className={styles.chartPanel} aria-label="Token 分布">
        <h3>Token 分布</h3>
        {has ? (
          <div className={styles.tokenBars}>
            {metrics.map(([label, value]) => (
              <div className={styles.tokenBar} key={label}>
                <span>{label}</span>
                <span className={styles.tokenTrack}>
                  <span
                    style={{
                      width: `${total > 0 ? (value / total) * 100 : 0}%`,
                    }}
                  />
                </span>
                <span>{formatCount(value)}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className={styles.hint}>暂无已记录用量。完成一次模型请求后显示分布。</p>
        )}
      </section>
      <SettingsGroup title="统计摘要">
        <SettingsRow title="总token" description="输入、输出和两类缓存用量之和。">
          {formatCount(has ? tokenTotal(data.totals) : null)}
        </SettingsRow>
        <SettingsRow title="缓存命中率" description="缓存读取占已记录输入总量的比例。">
          {data.cacheHitRate === null
            ? '暂无可计算记录'
            : `${(data.cacheHitRate * 100).toFixed(1)}%`}
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
function UsageTable({
  rows,
  onDetail,
}: {
  rows: UsageHistoryRow[];
  onDetail(row: UsageHistoryRow): void;
}) {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th>日期</th>
          <th>任务</th>
          <th className={styles.optional}>模型</th>
          <th>总token</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.workspaceId}:${row.sessionId}:${row.runId}`}>
            <td>
              {row.settledAt === null ? '日期未知' : new Date(row.settledAt).toLocaleDateString()}
            </td>
            <td>
              <ActionButton emphasis="tool" onClick={() => onDetail(row)}>
                {row.title || '未命名任务'}
              </ActionButton>
              <span className={styles.compact}>{row.model || '模型未知'}</span>
            </td>
            <td className={styles.optional}>
              {row.model || '模型未知'}
              <p className={styles.hint}>
                <ProviderSourceLogo
                  sourceKey={row.source.key}
                  name={row.source.title ?? undefined}
                  size={16}
                />{' '}
                {row.source.title || '来源未知'}
              </p>
            </td>
            <td>{formatCount(tokenTotal(row.tokens))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function UsageDetail({ row, close }: { row: UsageHistoryRow; close(): void }) {
  const access = useSystemSettings();
  const [error, setError] = useState('');
  const open = async () => {
    try {
      await access.openTask(row);
      close();
    } catch {
      setError('任务暂不可打开。请恢复连接或确认任务仍存在后重试。');
    }
  };
  return (
    <SystemDialog
      title={row.title || '任务用量'}
      onClose={close}
      actions={
        <ActionButton disabled={!access.port} onClick={() => void open()}>
          打开任务
        </ActionButton>
      }
    >
      <SettingsGroup title="本次运行">
        {error ? <p role="alert">{error}</p> : null}
        <SettingsRow title="模型">{row.model || '未知'}</SettingsRow>
        <SettingsRow title="模型来源">
          <ProviderSourceLogo
            sourceKey={row.source.key}
            name={row.source.title ?? undefined}
            size={16}
          />{' '}
          {row.source.title || '未知'}
        </SettingsRow>
        <SettingsRow title="请求次数">{formatCount(row.requests)}</SettingsRow>
        {(['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const).map(
          (key, i) => (
            <SettingsRow key={key} title={['输入token', '输出token', '缓存读取', '缓存写入'][i]}>
              {formatCount(row.tokens?.[key])}
            </SettingsRow>
          ),
        )}
      </SettingsGroup>
    </SystemDialog>
  );
}
