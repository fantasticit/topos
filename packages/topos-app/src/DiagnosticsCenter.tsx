import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from 'antd';
import { CircleCheck, CircleHelp, CircleX, RefreshCw } from 'lucide-react';

import {
  VERDICT_LABELS,
  doctorVerdict,
  pluginDiagnosticReports,
  sandboxBelowRequirement,
} from '@topos/doctor';
import type { RunDetail, SessionReplay } from '@topos/core/observability';

import { DiagnosticsExportSection } from './DiagnosticsExportSection.js';
import type {
  DiagnosticsExportView,
  DiagnosticsSelectionView,
  DiagnosticsTargetsView,
} from './diagnostics-view.js';
import { failureGroupsOf } from './failure-groups.js';
import { FailureGroupList } from './FailureGroupList.js';
import type { DoctorReport } from './observability-commands.js';
import { ReplayCenter, type ReplaySessionRef } from './ReplayCenter.js';
import { runInspectViewOf, type RunInspectView } from './run-inspect-view.js';
import type { RunRecord } from './run-ledger.js';
import { RunDetailCard } from './RunDetailCard.js';
import { RunIdChip } from './RunIdChip.js';
import styles from './diagnostics-center.module.css';

/**
 * 设置里的**诊断**那一格（`topos-observability` §10）。
 *
 * 五段，各回答一个不同的问题：
 *
 *  1. **这台机器现在行不行**——三项探测（`doctor.check`）。探测只此一份，住在
 *     `@topos/doctor/node`；这里只把结果摆出来，一个字的判断都不重算。
 *  2. **刚才那几次为什么停**——失败归因，**按「同一件事」并组**（`failure-groups.ts`）。
 *     判定与措辞都来自 `@topos/doctor`，**只有按平台分叉的那段沙箱说明**由宿主
 *     带过来（webview 里拿不到平台）。
 *  3. **那一次到底干了什么**——点进去 `run.inspect`。
 *  4. **这条对话从头到尾干了什么**——挑一条会话，`session.replay` 把它摊成每一次运行
 *     （`ReplayCenter`）。与第 3 段的区别是**主分组**：那一段按 `runId` 取一次，
 *     这一段把整条对话铺开——用户挑的是"哪次对话"，不是一个他从没见过的运行标识。
 *  5. **那条任务为什么没按预期跑**——挑出要看的插件资源与对话，把它们此刻在盘上的
 *     样子（连同每一次运行的完整过程）导成一份文件，让用户发得出来
 *     （`DiagnosticsExportSection`）。与前四段的区别是**它不在屏幕上作判断**：
 *     那份包是给人读的，而读它的人不在这台机器前。
 *
 * ## 版式：一段一个 `<section>`，平铺在一列里
 *
 * 四段之间**没有嵌套、没有并排**，各自只认自己那份数据——外层 `.body` 本来就是
 * 滚动容器，多一段不会挤坏任何一段。
 *
 * ## 失败清单从哪儿来
 *
 * 从这个客户端见过的运行台账（`run-ledger.ts`）里挑没能好好收场的那些。宿主没有
 * 「列出所有失败运行」这个方法，而帧流里本来就有终态与错误码——多问一次等于第二份
 * 真相。代价是**它只认这个客户端在线期间见过的**：重启之后清单是空的，而盘上的
 * 日志仍在。这是一笔明知的欠账。
 */
export function DiagnosticsCenter(props: {
  onCheck: () => Promise<DoctorReport>;
  onInspect: (query: { sessionId: string; runId: string }) => Promise<RunDetail>;
  /** 这个客户端见过的、没能好好收场的运行，最近的在前。 */
  failedRuns: readonly RunRecord[];
  /**
   * 挑得出来的会话，**按宿主给的顺序原样传**（那是标识字典序，不是时间顺序）。
   * 不重排：重排要么得先把每条都回放一遍，要么得编一个时间。
   */
  sessions?: readonly ReplaySessionRef[] | undefined;
  /** 把一条会话摊成它的每一次运行。**不给就不摆第四段**。 */
  onReplay?: ((query: { sessionId: string }) => Promise<SessionReplay>) | undefined;
  /** 列出可导出的插件资源与对话。**与下一条要齐了才摆第五段**。 */
  onLoadDiagnosticsTargets?: (() => Promise<DiagnosticsTargetsView>) | undefined;
  /** 导出挑中的那些。**不给就不摆第五段**，与上一条同规矩。 */
  onExportDiagnostics?:
    ((selection: DiagnosticsSelectionView) => Promise<DiagnosticsExportView>) | undefined;
  /** 打开那份文件所在的位置。不给即只摆路径，不摆那颗钮。 */
  onRevealDiagnosticsExport?: (() => Promise<void>) | undefined;
}) {
  const { onCheck, onInspect } = props;
  /*
   * 「今天是哪一天」读一次就钉住（与资料页同一条）：每次重渲都读的话，跨过零点的
   * 那一刻整列时刻会集体多出或少掉一个日期前缀，而用户正盯着它。
   */
  const [today] = useState(() => Date.now());
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [detail, setDetail] = useState<RunInspectView | null>(null);
  const [detailError, setDetailError] = useState('');

  const check = useCallback(() => {
    setChecking(true);
    setError('');
    return onCheck().then(
      (next) => {
        setReport(next);
        setChecking(false);
      },
      (reason: unknown) => {
        // 自检自己失败了要说出来：一片空白与"三项全过"在屏幕上分不开。
        setError(reason instanceof Error ? reason.message : String(reason));
        setChecking(false);
      },
    );
  }, [onCheck]);
  useEffect(() => {
    void check();
  }, [check]);

  const sandboxRemedy = report?.sandboxRemedy ?? '';
  /*
   * 并组是纯函数，但**别每次重渲都跑一遍**：每来一帧这一页都会重渲，而这一步要为
   * 每一次失败各做一次归因。依赖只有清单与那段平台说明，两者都变得很少。
   */
  const groups = useMemo(
    () => failureGroupsOf(props.failedRuns, sandboxRemedy),
    [props.failedRuns, sandboxRemedy],
  );
  const inspect = (run: RunRecord): void => {
    setDetail(null);
    setDetailError('');
    void onInspect({ sessionId: run.sessionId, runId: run.runId }).then(
      (found) => {
        setDetail(runInspectViewOf(found, sandboxRemedy));
      },
      (reason: unknown) => {
        setDetailError(reason instanceof Error ? reason.message : String(reason));
      },
    );
  };

  return (
    <div className={styles.center}>
      <section className={styles.section}>
        <div className={styles.sectionHead}>
          {/*
           * 结论说成中文，**码只留在 `data-doctor-verdict` 上给机器读**：一个
           * 「环境自检 · sandbox-unavailable」的标题，把用户唯一需要看懂的那半句
           * 换成了实现细节。说法来自 doctor 的登记表，这里一个字都不编。
           */}
          <h3 className={styles.heading} data-doctor-heading="">
            环境自检{report === null ? '' : ` · ${VERDICT_LABELS[doctorVerdict(report.facts)]}`}
          </h3>
          <Button
            size="small"
            icon={<RefreshCw size={13} />}
            loading={checking}
            data-doctor-recheck=""
            onClick={() => {
              void check();
            }}
          >
            重新检测
          </Button>
        </div>
        {error === '' ? null : (
          // 诊断页存在的理由就是产出一段能贴进 bug 报告的文字，得让人抄得走。
          <p className={styles.error} data-doctor-error="" data-selectable>
            环境自检未能执行：{error}
          </p>
        )}
        {report === null ? (
          <p className={styles.hint}>正在检测运行环境与扩展能力……</p>
        ) : (
          <div className={styles.section} data-doctor-verdict={doctorVerdict(report.facts)}>
            {/*
             * **原样传三态**：探测在端点没配全时给的是 `undefined`（一个请求都没发），
             * 折成 `false` 等于把"没问过"说成"问了没通"——用户会去查一次根本没发生过的
             * 请求，而"没问过"那一档也就在产线里永远到不了。
             */}
            <ProbeRow
              name="endpoint"
              title="模型端点"
              ok={report.facts.endpoint.reachable}
              detail={endpointDetailOf(report)}
            />
            <ProbeRow
              name="sandbox"
              title="沙箱"
              ok={report.facts.sandbox.available}
              detail={sandboxDetailOf(report)}
            />
            {pluginDiagnosticReports(report.facts.plugins).map(({ key, label, summary, detail }) =>
              detail === undefined ? (
                <div key={key} data-plugin-diagnostic={key}>
                  {label}：{summary}
                </div>
              ) : (
                <details key={key} data-plugin-diagnostic={key}>
                  <summary>
                    {label}：{summary}
                  </summary>
                  <p data-selectable>{detail}</p>
                </details>
              ),
            )}
          </div>
        )}
      </section>

      <section className={styles.section}>
        {/*
         * 标题与它下面那一堆卡片此前是脱开的——一行灰字孤零零地飘在上面，读起来
         * 不像"这一段的名字"。给它一条底线，再把「共几次 / 几类」摆在同一行右端：
         * 那个数正是这一段存在的理由。
         */}
        <div className={styles.sectionHead}>
          <h3 className={styles.heading}>异常结束的运行</h3>
          {groups.length === 0 ? null : (
            <span
              className={styles.tallyNote}
              data-failure-tally=""
              data-groups={String(groups.length)}
              data-runs={String(props.failedRuns.length)}
            >
              共 {props.failedRuns.length} 次 · {groups.length} 类
            </span>
          )}
        </div>
        {groups.length === 0 ? (
          <p className={styles.empty}>
            本次连接期间没有失败的运行。此列表仅记录当前会话，重启后清空。
          </p>
        ) : (
          <FailureGroupList groups={groups} today={today} onInspect={inspect} />
        )}
      </section>

      {detailError === '' ? null : (
        <p className={styles.error} data-inspect-error="" data-selectable>
          无法读取该运行的明细：{detailError}
        </p>
      )}
      {detail === null ? null : (
        <section className={styles.section}>
          {/* 标识摆成可复制的短芯片：全长塞进标题里，把标题本身挤成了一串十六进制。 */}
          <div className={styles.sectionHead}>
            <h3 className={styles.heading}>运行明细</h3>
            <RunIdChip runId={detail.runId} />
          </div>
          <RunDetailCard view={detail} />
        </section>
      )}
      {/*
       * 第四段：**挑一条对话，把它每一次运行都摊开看**。与上面三段一样只认自己那份
       * 数据，平铺进这一列即可，没有动任何一段既有布局。
       *
       * **不给回放的口子就不摆这一段**（与设置页那几格同一条）：摆一个点了没反应的
       * 列表，比没有这一段糟得多。
       */}
      {props.onReplay === undefined ? null : (
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={styles.heading}>对话回放</h3>
          </div>
          <ReplayCenter
            sessions={props.sessions ?? []}
            onReplay={props.onReplay}
            sandboxRemedy={sandboxRemedy}
          />
        </section>
      )}
      {/*
       * 第五段：**把挑中的那些此刻在盘上的样子导出去**。
       *
       * 它与上面四段的分工不同——那四段都在这台机器上作判断并把结论画出来，而这一段
       * 产出的是一份**给别处的人读**的文件。插件资源的故障往往出在"盘上那份文档到底
       * 是哪一版""那一次到底跑了什么"，而这两件事截图都截不出来。
       *
       * **两个口子要齐了才摆**：只有导出而列不出清单的话，用户点开的是一个永远
       * 转圈的弹窗。
       */}
      {props.onExportDiagnostics === undefined ||
      props.onLoadDiagnosticsTargets === undefined ? null : (
        <DiagnosticsExportSection
          onLoadTargets={props.onLoadDiagnosticsTargets}
          onExport={props.onExportDiagnostics}
          {...(props.onRevealDiagnosticsExport === undefined
            ? {}
            : { onReveal: props.onRevealDiagnosticsExport })}
        />
      )}
    </div>
  );
}

/**
 * 一项探测。`ok` 三态：过了 / 没过 / **不知道**——端点没配全时一个请求都不发，
 * 那时连通性是"没问过"，把它显示成失败会让用户去查一个根本没发生过的请求。
 */
function ProbeRow(props: { name: string; title: string; ok: boolean | undefined; detail: string }) {
  return (
    <div
      className={styles.row}
      data-doctor-probe={props.name}
      data-ok={props.ok === undefined ? 'unknown' : String(props.ok)}
    >
      <span className={styles.dot}>{probeIconOf(props.ok)}</span>
      <div className={styles.rowBody}>
        <span className={styles.rowTitle}>{props.title}</span>
        {/* 地址/密钥来源、缺哪几项配置、沙箱强制级别——都是照着去改配置用的事实值。 */}
        <p className={styles.rowDetail} data-selectable>
          {props.detail}
        </p>
      </div>
    </div>
  );
}

function probeIconOf(ok: boolean | undefined) {
  if (ok === undefined) {
    return <CircleHelp size={15} />;
  }
  return ok ? <CircleCheck size={15} /> : <CircleX size={15} />;
}

function endpointDetailOf(report: DoctorReport): string {
  const endpoint = report.facts.endpoint;
  if (!endpoint.configured) {
    return (
      `尚未配置：${endpoint.missing.join('、')}。` +
      '配置齐全之前不会发出任何请求，因此连通性显示为「未检测」。' +
      '请在「设置 → 模型」中补齐上述项。'
    );
  }
  return `${endpoint.detail}（地址来自 ${endpoint.sources.baseUrl}、密钥来自 ${endpoint.sources.apiKey}、模型来自 ${endpoint.sources.model}）`;
}

function sandboxDetailOf(report: DoctorReport): string {
  const sandbox = report.facts.sandbox;
  const below = sandboxBelowRequirement(sandbox)
    ? ` 实际为 ${String(sandbox.enforcement)}，低于部署要求的 ${sandbox.required}。`
    : '';
  const remedy = sandbox.available || report.sandboxRemedy === '' ? '' : ` ${report.sandboxRemedy}`;
  return `${sandbox.detail}${below}${remedy}`;
}
