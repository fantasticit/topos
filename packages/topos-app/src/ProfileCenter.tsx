import { useEffect, useState } from 'react';
import { Tooltip } from 'antd';

import { dayKeyOf } from '@topos/core/observability';
import type { RankEntry, SessionStats } from '@topos/core/observability';

import { timeZoneOffsetMinutes, type StatsOverview } from './observability-commands.js';
import { profileViewOf, type HeatCell, type ProfileView } from './profile-stats.js';
import { useUiContributions, PluginMountPoint } from './ui-extensions.js';
import { tokenCellTitleOf } from './token-heatmap.js';
import styles from './profile-center.module.css';

/**
 * 设置里的**资料**那一格（`topos-observability` §9）。
 *
 * 显示的每一个数字都从会话日志折出来（`stats.overview` → `foldStats`），**没有一项
 * 是这一层算的**：算在这里就等于第二份真相，而两份真相迟早对不上且没有东西会报错。
 *
 * ## 不照搬参考截图里的概念
 *
 * 「快速模式 61%」「推理强度 轻度」「Pro 徽章」在 topos 里没有对应物，因此这里
 * 一个都没有。编一个出来的成本不是多一格，是用户会照着那个数字做判断。
 *
 * ## token 那一栏可能整个不在
 *
 * `run.settled` 落地之前的运行，token 与失败码**永久缺失**。一条记账都没有时那一栏
 * 整个不渲染（design D8）——显示 0 是在断言"没烧过"，而事实是"当时没记下来"。
 */
export function ProfileCenter(props: {
  /** 去问一次 `stats.overview`。**不给即这一格不该出现**（见 `AppSettings`）。 */
  onLoad: () => Promise<StatsOverview>;
}) {
  const { onLoad } = props;
  const contributions = useUiContributions('panes.action', 'root').filter(
    (one) => one.target === 'profile.statistics',
  );
  const [statistics, setStatistics] = useState<SessionStats>();
  /*
   * 「现在几点、在哪个时区」读一次就钉住。每次重渲都读的话，热力图会在用户盯着
   * 它的时候悄悄挪一格，而那一格的含义（"今天"）也就跟着变了。
   */
  const [clock] = useState(() => ({ now: Date.now(), offset: timeZoneOffsetMinutes() }));
  const [view, setView] = useState<ProfileView | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    onLoad().then(
      (overview) => {
        if (alive) {
          setView(profileViewOf(overview, clock.now, clock.offset));
          setStatistics(overview.stats);
        }
      },
      (reason: unknown) => {
        /*
         * **拉不回来要说出来。** 停在一个空白面板上的话，它与"这台机器上什么都没
         * 发生过"在屏幕上一模一样，而两者的下一步完全不同。
         */
        if (alive) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [onLoad, clock]);

  if (error !== '') {
    return (
      <div className={styles.center}>
        <p className={styles.error} data-profile-error="">
          统计数据获取失败：{error}
        </p>
      </div>
    );
  }
  if (view === null) {
    return (
      <div className={styles.center}>
        <p className={styles.hint}>正在根据会话日志汇总……</p>
      </div>
    );
  }
  return (
    <div className={styles.center}>
      {(statistics?.pluginIssues?.length ?? 0) === 0 ? null : (
        <p
          className={styles.gap}
          role="alert"
          data-plugin-statistics-issues={statistics?.pluginIssues.length}
        >
          有 {statistics?.pluginIssues.length}{' '}
          项插件统计未能生成，相关数据未计入汇总。请检查插件状态后重试。
        </p>
      )}
      {/*
       * **读不出来的那几份要摆在最前面。**
       *
       * 它们在遍历时被静默跳过，于是这一页每一个数字都偏小；而下面那句「对话次数不含
       * 派生会话」的说明正好会把这种偏差解释成理所当然——一句合理的解释盖住一处真实的
       * 数据缺失，正是 design D8 要防的那件事。
       *
       * **`0` 与"宿主没报"都不摆**：前者是噪音，后者说不出话。
       */}
      {view.unreadable === undefined || view.unreadable <= 0 ? null : (
        <p className={styles.gap} data-unreadable="" data-value={String(view.unreadable)}>
          有 {view.unreadable} 份日志无法读取，本次统计已跳过它们，因此下列数字均为下界。
        </p>
      )}
      <section className={styles.section}>
        {/*
         * 这一段此前**没有标题**，而下面三段都有——于是它读起来像页面的引子而不是
         * 一段并列的内容，四段之间的层级也就说不清了。
         */}
        <div className={styles.sectionHead}>
          <h3 className={styles.heading}>概览</h3>
          <span className={styles.scope}>跨全部工作区</span>
        </div>
        <div className={styles.tiles}>
          <Tile name="conversations" label="对话次数" value={view.conversations} />
          <Tile name="sessions" label="会话总数（含派生）" value={view.sessions} />
          <Tile name="turns" label="轮次" value={view.turns} />
          <Tile name="current-streak" label="当前连续天数" value={view.currentStreakDays} />
          <Tile name="longest-streak" label="最长连续天数" value={view.longestStreakDays} />
          <Tile
            name="longest-session"
            label="最长单次会话"
            value={view.longestSessionMs}
            display={durationTextOf(view.longestSessionMs)}
          />
        </div>
        <p className={styles.hint}>
          「对话次数」不含子代理与团队成员产生的派生会话；「会话总数」包含它们，因为它们同样消耗
          token。
        </p>
      </section>

      {view.tokens === undefined ? null : (
        <section
          className={styles.section}
          data-token-panel=""
          data-token-since={
            view.tokens.since === undefined ? '' : dayKeyOf(view.tokens.since, clock.offset)
          }
        >
          <div className={styles.sectionHead}>
            <h3 className={styles.heading}>Token 消耗</h3>
          </div>
          <div className={styles.tokenPanel}>
            <span
              className={styles.tokenTotal}
              data-profile-stat="tokens-total"
              data-value={String(view.tokens.totalTokens)}
            >
              {countTextOf(view.tokens.totalTokens)}
            </span>
            <div className={styles.tokenParts}>
              <TokenPart label="输入" value={view.tokens.inputTokens} />
              <TokenPart label="输出" value={view.tokens.outputTokens} />
              <TokenPart label="缓存读" value={view.tokens.cacheReadTokens} />
              <TokenPart label="缓存写" value={view.tokens.cacheWriteTokens} />
              <TokenPart label="有记账的运行" value={view.tokens.runs} />
            </div>
            <p className={styles.since}>{sinceTextOf(view.tokens.since, clock.offset)}</p>
          </div>
        </section>
      )}

      {/*
       * **Token 活动**：这一页上唯一那张方格图。
       *
       * 它画的是"哪天烧得多"，不是"哪天开过工"——旁边曾经还有一张按轮次的，撤了：
       * 一天十轮小问答与一天跑一次长任务，轮次一样而 token 差两个数量级，两张摆在
       * 一起只有后者说得出用量的形状。轮次那本账仍然在（连续天数就是从它算的），
       * 只是不再单画一张图。
       *
       * **图铺到哪儿、从哪天到哪天要写出来**：一张没有横轴的方格图，用户读得出
       * 密疏却读不出这是半年还是一年——而"最近一周很空"与"半年前很空"是两件事。
       * 起讫日直接取自图的两端，不另算一份。
       *
       * 提示走 `Tooltip` 而不是原生 `title`：后者要停一秒才出来、样式跟着系统走，
       * 而这一格上要说的是"哪天、多少"——那是扫图时随手要看的东西，慢一秒就等于没有。
       */}
      <section className={styles.section} data-profile-section="tokens">
        <div className={styles.sectionHead}>
          <h3 className={styles.heading}>Token 活动</h3>
          <span className={styles.scope} data-token-heatmap-scope="">
            {heatmapScopeTextOf(view.tokenHeatmap)}
          </span>
        </div>
        <div className={styles.heatmap} data-token-heatmap="">
          {view.tokenHeatmap.map((cell) => (
            <Tooltip key={cell.day} title={tokenCellTitleOf(cell)} mouseEnterDelay={0}>
              <span
                className={styles.cell}
                data-heat-level={String(cell.level)}
                data-token-cell={cell.day}
              />
            </Tooltip>
          ))}
        </div>
        <div className={styles.legend}>
          <span>少</span>
          {[0, 1, 2, 3, 4].map((level) => (
            <span key={level} className={styles.cell} data-heat-level={String(level)} />
          ))}
          <span>多</span>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h3 className={styles.heading}>用得最多的</h3>
        </div>
        <div className={styles.ranks}>
          <RankCard
            group="tools"
            title={`工具 · 共 ${countTextOf(view.toolCalls)} 次`}
            entries={view.tools}
          />
          {contributions.map((contribution) => (
            <PluginMountPoint
              key={contribution.id}
              contribution={contribution}
              input={{ statistics }}
            />
          ))}
          <RankCard group="models" title="模型 · 按运行次数统计" entries={view.models} />
        </div>
      </section>
    </div>
  );
}

function Tile(props: { name: string; label: string; value: number; display?: string }) {
  return (
    <div className={styles.tile} data-profile-stat={props.name} data-value={String(props.value)}>
      <span className={styles.tileValue}>{props.display ?? countTextOf(props.value)}</span>
      <span className={styles.tileLabel}>{props.label}</span>
    </div>
  );
}

function TokenPart(props: { label: string; value: number }) {
  return (
    <div className={styles.tokenPart}>
      <span className={styles.tokenPartValue}>{countTextOf(props.value)}</span>
      <span className={styles.tileLabel}>{props.label}</span>
    </div>
  );
}

/** 一张排行卡。**空表就说空**，不摆一张什么都没有的卡让人以为它坏了。 */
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

/**
 * 热力图铺到哪儿，**取自图本身的两端**。
 *
 * 不去读 `HEATMAP_WEEKS` 也不另算一遍日期：那是第二份真相，铺的天数一改就对不上，
 * 而屏幕上那句话看起来毫无破绽。
 */
function heatmapScopeTextOf(cells: readonly HeatCell[]): string {
  const first = cells[0]?.day;
  const last = cells.at(-1)?.day;
  if (first === undefined || last === undefined) {
    return '';
  }
  return `${first} 至 ${last}`;
}

/** 大数字读起来要不费劲。**只影响显示**，`data-value` 上永远是原始整数。 */
function countTextOf(value: number): string {
  if (value < 10_000) {
    return String(value);
  }
  if (value < 100_000_000) {
    return `${(value / 10_000).toFixed(1)} 万`;
  }
  return `${(value / 100_000_000).toFixed(2)} 亿`;
}

function durationTextOf(ms: number): string {
  if (ms <= 0) {
    return '—';
  }
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) {
    return `${Math.max(1, minutes)} 分钟`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} 小时 ${minutes % 60} 分`;
  }
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}

/**
 * 起算日那一句。
 *
 * **不知道的时候要如实说不知道**：记了账却没有起算日（`run.settled` 没带 `at`）
 * 是真会发生的，那时含糊过去比说不出来更糟——用户会把这个数字当成全部。
 */
function sinceTextOf(since: number | undefined, offset: number): string {
  if (since === undefined) {
    return '起算时间未知：本批记录均无时间戳。此数值仅涵盖已记账部分，非全量。';
  }
  return `自 ${dayKeyOf(since, offset)} 起统计。`;
}
