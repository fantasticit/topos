import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { Button } from '@topos/ui/controls.js';
import {
  RefreshCw as ArrowsClockwise,
  CircleCheck as CheckCircle,
  CircleHelp as Question,
  CircleX as XCircle,
} from '@topos/ui/icons.js';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { RunDetail, SessionReplay } from '@topos/core/observability';
import {
  VERDICT_LABELS,
  doctorVerdict,
  sandboxBelowRequirement,
  settingSourceLabel,
  type SettingSources,
} from '@topos/doctor';

import { type DoctorReport } from '@/features/diagnostics/model/observability-types.js';
import type { RunRecord } from '@/features/diagnostics/model/run-ledger.js';
import { failureGroupsOf } from '../model/failure-groups.js';
import { runInspectViewOf, type RunInspectView } from '../model/run-inspect-view.js';
import type { ReactNode } from 'react';
import { FailureGroupList } from './FailureGroupList.js';
import { ReplayCenter, type ReplaySessionRef } from './ReplayCenter.js';
import { RunDetailCard } from './RunDetailCard.js';
import { RunIdChip } from './RunIdChip.js';
import styles from './diagnostics-center.module.css';

function diagnosticOk(status: 'ok' | 'warning' | 'failed'): boolean | undefined {
  if (status === 'ok') {
    return true;
  }
  return status === 'failed' ? false : undefined;
}

export function DiagnosticsCenter(props: {
  onCheck: () => Promise<DoctorReport>;
  onConfigureModels?: (() => void) | undefined;
  onInspect: (query: { sessionId: string; runId: string }) => Promise<RunDetail>;

  failedRuns: readonly RunRecord[];

  sessions?: readonly ReplaySessionRef[] | undefined;

  onReplay?: ((query: { sessionId: string }) => Promise<SessionReplay>) | undefined;
}) {
  const { onCheck, onInspect } = props;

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
          <h3 className={styles.heading} data-doctor-heading="">
            环境自检
            {report === null
              ? ''
              : ` · ${doctorVerdict(report.facts) === 'endpoint-unconfigured' ? '模型服务未配置' : VERDICT_LABELS[doctorVerdict(report.facts)]}`}
          </h3>
          <Button
            size="small"
            icon={
              <RefreshIcon waiting={checking && report !== null}>
                <ArrowsClockwise size={13} />
              </RefreshIcon>
            }
            aria-busy={checking}
            aria-disabled={checking}
            data-doctor-recheck=""
            onClick={() => {
              if (!checking) {
                void check();
              }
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
          <p className={styles.hint} role="status">
            {checking ? '正在检测运行环境与插件…' : null}
          </p>
        ) : (
          <div className={styles.probeGroup} data-doctor-verdict={doctorVerdict(report.facts)}>
            <ProbeRow
              name="endpoint"
              title="模型服务连接"
              ok={report.facts.endpoint.reachable}
              detail={
                <EndpointDetail report={report} onConfigureModels={props.onConfigureModels} />
              }
            />
            <ProbeRow
              name="sandbox"
              title="文件访问保护"
              ok={report.facts.sandbox.available}
              detail={sandboxDetailOf(report)}
            />
            {report.facts.diagnostics.map((diagnostic, index) => (
              <ProbeRow
                key={`${diagnostic.title}-${index}`}
                name={`plugin-${index}`}
                title={diagnostic.title}
                ok={diagnosticOk(diagnostic.status)}
                detail={diagnostic.detail}
              />
            ))}
          </div>
        )}
      </section>

      <section className={styles.section}>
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
            本次连接期间没有失败的运行。此列表仅记录当前对话，重启后清空。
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
          <div className={styles.sectionHead}>
            <h3 className={styles.heading}>运行明细</h3>
            <RunIdChip runId={detail.runId} />
          </div>
          <RunDetailCard view={detail} />
        </section>
      )}
      {}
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
    </div>
  );
}

function ProbeRow(props: {
  name: string;
  title: string;
  ok: boolean | undefined;
  detail: ReactNode;
}) {
  return (
    <div
      className={styles.row}
      data-doctor-probe={props.name}
      data-ok={props.ok === undefined ? 'unknown' : String(props.ok)}
    >
      <span className={styles.dot}>{probeIconOf(props.ok)}</span>
      <div className={styles.rowBody}>
        <span className={styles.rowTitle}>{props.title}</span>
        <div className={styles.rowDetail} data-selectable>
          {props.detail}
        </div>
      </div>
    </div>
  );
}

function probeIconOf(ok: boolean | undefined) {
  if (ok === undefined) {
    return <Question size={15} />;
  }
  return ok ? <CheckCircle size={15} /> : <XCircle size={15} />;
}

function EndpointDetail({
  report,
  onConfigureModels,
}: {
  report: DoctorReport;
  onConfigureModels?: (() => void) | undefined;
}) {
  const endpoint = report.facts.endpoint;
  if (!endpoint.configured) {
    return (
      <div className={styles.endpointDetail}>
        <span>
          未设置
          {endpoint.missing
            .map(
              (key) =>
                ({ baseUrl: '服务地址', model: '模型', apiKey: '访问密钥' })[key] ?? '连接信息',
            )
            .join('和')}
          。配置齐全之前不会发出请求。请在模型设置中补齐上述项。
        </span>
        {onConfigureModels === undefined ? null : (
          <Button data-endpoint-configure-models onClick={onConfigureModels}>
            打开模型设置
          </Button>
        )}
      </div>
    );
  }
  if (endpoint.reachable === true) {
    return (
      <div className={styles.endpointDetail}>
        <span>模型服务可访问，已收到服务响应。</span>
        <span className={styles.endpointNote} data-endpoint-scope="">
          此项仅验证网络连通性，不验证密钥权限或模型调用。
        </span>
        <EndpointSources sources={endpoint.sources} />
      </div>
    );
  }
  return (
    <div className={styles.endpointDetail}>
      <span>无法连接模型服务。请确认服务已启动，并检查提供商地址、网络与代理设置后重新检测。</span>
      {onConfigureModels === undefined ? null : (
        <Button data-endpoint-configure-models onClick={onConfigureModels}>
          打开模型设置
        </Button>
      )}
      <span data-endpoint-raw-detail="" data-selectable>
        {endpoint.detail}
      </span>
      <EndpointSources sources={endpoint.sources} />
    </div>
  );
}

function EndpointSources({ sources }: { sources: SettingSources }) {
  const entries = [
    ['地址', sources.baseUrl],
    ['密钥', sources.apiKey],
    ['模型', sources.model],
  ] as const;
  return (
    <span className={styles.endpointSources}>
      配置来源：
      {entries.map(([name, source], index) => (
        <span key={name} data-endpoint-source={source}>
          {index === 0 ? '' : '、'}
          {name}来自{settingSourceLabel(source)}
        </span>
      ))}
    </span>
  );
}

function sandboxDetailOf(report: DoctorReport): string {
  const sandbox = report.facts.sandbox;
  const below = sandboxBelowRequirement(sandbox)
    ? ` 实际为 ${String(sandbox.enforcement)}，低于部署要求的 ${sandbox.required}。`
    : '';
  const remedy = sandbox.available || report.sandboxRemedy === '' ? '' : ` ${report.sandboxRemedy}`;
  return `${sandbox.detail}${below}${remedy}`;
}
