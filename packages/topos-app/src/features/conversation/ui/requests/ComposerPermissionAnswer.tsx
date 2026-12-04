import { useId, useState } from 'react';
import { Select } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { ShieldAlert as ShieldWarning } from '@topos/ui/icons.js';
import { BrandIcon } from '@topos/ui/shared/ui/BrandIcon.js';
import type { PermissionRequest } from '@topos/core/protocol';
import type { AnswerAction } from '@/features/conversation/model/requests/pending-request.js';
import {
  type ApprovalCandidate,
  approvalCandidateLabel,
  approvalCandidateRange,
  approvalModeLabel,
  approvalTargetLabel,
  approvalTitle,
  approvalViolationTarget,
} from '@/features/conversation/model/requests/approval-presentation.js';
import styles from '@/features/conversation/ui/requests/composer-permission.module.css';

/**
 * 卡头：「权限审批 · {标题}」、请求方标记（只在执行方发起时有）与审批模式。
 *
 * 请求方标记是品牌图标加名称；图按不透明种子由贡献方清单解析，查不到就只显示名称，不放占位图标。
 * 插件标识只进审计，不上屏。
 */
function PermissionHeader(props: { request: PermissionRequest }) {
  const { request } = props;
  const title = approvalTitle(request);
  const requester = request.requester;
  return (
    <header
      className={styles.head}
      data-permission-header
      data-permission-category={request.category}
    >
      <strong className={requester === undefined ? undefined : styles.titleWithRequester}>
        <ShieldWarning size={16} aria-hidden /> 权限审批
        {title ? ` · ${title}` : ''}
        {requester === undefined ? null : (
          <span className={styles.requester} data-request-requester={requester.product ?? ''}>
            <BrandIcon seed={requester.product} fallback={null} size={14} />
            <span className={styles.requesterName} data-request-requester-name>
              {requester.name}
            </span>
          </span>
        )}
      </strong>
      <span>{approvalModeLabel(request.approvalMode)}</span>
    </header>
  );
}

/**
 * 这一次要做什么、对什么做：操作行（请求带操作说明时才有）在前，目标或命令在后。
 * 操作说明由工具给出，平台只原样呈现，不解释内容。
 */
function PermissionSummary(props: {
  request: PermissionRequest;
  command: string | undefined;
  patterns: readonly string[] | undefined;
  hasPatternCandidate: boolean;
}) {
  const { request, command, patterns } = props;
  const exactHint = props.hasPatternCandidate
    ? '精确授权仅匹配相同命令；选择匹配命令授权可允许参数变化。'
    : '仅允许执行相同命令；不同参数需重新审批。';
  return (
    <div data-permission-summary>
      {request.action === undefined ? null : (
        <p className={styles.action} data-approval-action data-selectable>
          本次操作：{request.action}
        </p>
      )}
      {command === undefined ? (
        <p className={styles.target} data-approval-target>
          {request.target === undefined
            ? approvalViolationTarget(request.violation)
            : approvalTargetLabel(request.target)}
        </p>
      ) : (
        <details className={styles.details} data-command-original open>
          <summary>执行命令</summary>
          <pre
            className={styles.command}
            data-approval-command
            data-selectable
            tabIndex={0}
            aria-label="完整命令"
          >
            {command}
          </pre>
        </details>
      )}
      {command === undefined ? null : (
        <p
          className={styles.hint}
          data-command-match-policy={patterns === undefined ? 'exact' : 'pattern'}
        >
          {patterns === undefined
            ? exactHint
            : '复合命令全部获准才会执行；目录、解释器或沙箱变化需重新审批。'}
        </p>
      )}
    </div>
  );
}

/** 「更改范围」展开：只有一个候选时没有可改的范围，不渲染。 */
function ScopeOptions(props: {
  candidates: readonly ApprovalCandidate[];
  selectedId: string | undefined;
  onChange: (id: string) => void;
  choiceId: string;
  rangeId: string;
}) {
  if (props.candidates.length <= 1) {
    return null;
  }
  return (
    <details className={styles.details} data-scope-options>
      <summary>更改范围</summary>
      <label className={styles.choice} htmlFor={props.choiceId}>
        授权范围
        <Select
          id={props.choiceId}
          {...(props.selectedId === undefined ? {} : { value: props.selectedId })}
          onChange={props.onChange}
          aria-describedby={props.rangeId}
          virtual={false}
          options={props.candidates.map((candidate) => ({
            value: candidate.id,
            label: (
              <span data-answer-candidate={candidate.id}>{approvalCandidateLabel(candidate)}</span>
            ),
          }))}
        />
      </label>
    </details>
  );
}

/** 拒绝的后果说明：卡上没有任何拒绝候选时，这句话对不上按钮，不渲染。 */
function DenialBehavior(props: {
  candidates: readonly ApprovalCandidate[];
  selected: ApprovalCandidate | undefined;
}) {
  const { selected } = props;
  if (!props.candidates.some((candidate) => candidate.action === 'deny')) {
    return null;
  }
  const rule = selected?.action === 'deny' && selected.scope === 'workspace';
  return (
    <p className={styles.hint} data-denial-behavior={rule ? 'rule' : 'once'}>
      {rule
        ? '以后命中此拒绝规则时不再询问，但会在任务中显示已拒绝及原因，并记录审计。'
        : '拒绝仅对本次调用生效，后续仍可能请求授权；处理结果会记录在审计日志。'}
    </p>
  );
}

export function ComposerPermissionAnswer(props: {
  request: PermissionRequest;
  onAction: (action: AnswerAction) => void;
}) {
  const { request } = props;
  const candidates = (request.candidates ?? []).filter(
    (candidate) => request.violation.enforcedBy !== 'kernel' || candidate.action === 'deny',
  );
  const fallback =
    candidates.find((candidate) => candidate.action === 'allow' && candidate.scope === 'call') ??
    candidates.find((candidate) => candidate.scope === 'call');
  const [selectedId, setSelectedId] = useState(fallback?.id);
  const selected = candidates.find((candidate) => candidate.id === selectedId) ?? fallback;
  const patterns =
    selected?.matcher?.kind === 'command-pattern' ? selected.matcher.patterns : undefined;
  const choiceId = useId();
  const rangeId = useId();
  const denyOnce = candidates.find(
    (candidate) => candidate.action === 'deny' && candidate.scope === 'call',
  );
  const command =
    request.command ??
    (request.violation.kind === 'command.exact' ? request.violation.command : undefined);
  const cwd = request.target?.kind === 'command' ? request.target.cwd : undefined;
  const directory =
    cwd ?? (request.violation.kind === 'command.exact' ? request.violation.cwd : undefined);
  return (
    <section className={styles.panel} data-permission-panel>
      <PermissionHeader request={request} />
      <h3 className={styles.confirmTitle}>
        {selected === undefined
          ? '请选择授权范围'
          : `授权范围：${approvalCandidateLabel(selected)}`}
      </h3>
      <div className={styles.body} data-permission-scroll>
        <PermissionSummary
          request={request}
          command={command}
          patterns={patterns}
          hasPatternCandidate={candidates.some(
            (candidate) => candidate.matcher?.kind === 'command-pattern',
          )}
        />
        {directory === undefined ? null : (
          <p className={styles.target} data-approval-cwd data-selectable>
            运行目录：{directory}
          </p>
        )}
        {/* 判据只有请求上的单次放行标记一处，不从候选个数反推。 */}
        {request.userOnce === true ? (
          <p className={styles.hint} data-approval-user-once>
            此操作每次都需要您确认，不能设为长期允许。
          </p>
        ) : null}
        <ScopeOptions
          candidates={candidates}
          selectedId={selected?.id}
          onChange={setSelectedId}
          choiceId={choiceId}
          rangeId={rangeId}
        />
        {patterns === undefined ? null : (
          <pre
            className={styles.command}
            data-command-patterns
            data-selectable
            tabIndex={0}
            aria-label="命令匹配模式"
          >
            {patterns.join('\n')}
          </pre>
        )}
        <p
          className={styles.hint}
          id={rangeId}
          aria-live="polite"
          data-candidate-range={selected?.id}
        >
          {selected === undefined
            ? '没有可用的授权候选，请取消本次审批。'
            : approvalCandidateRange(selected, request.target)}
        </p>

        <DenialBehavior candidates={candidates} selected={selected} />
        <details className={styles.details} data-approval-details>
          <summary>技术详情与风险来源</summary>
          <p>
            {request.violation.enforcedBy === 'kernel' ? '内核强制保护，不能放行' : '审批策略判定'}
          </p>
          <pre className={styles.technical} data-selectable>
            {JSON.stringify(
              { violation: request.violation.kind, target: selected?.matcher ?? request.target },
              null,
              2,
            )}
          </pre>
        </details>
      </div>
      <footer className={styles.foot}>
        <Button
          type="primary"
          danger={selected?.action === 'deny'}
          htmlType="button"
          data-answer-confirm
          disabled={selected === undefined}
          onClick={() => {
            if (selected !== undefined) {
              props.onAction({ kind: 'candidate', candidateId: selected.id });
            }
          }}
        >
          {selected === undefined ? '确认选择' : approvalCandidateLabel(selected)}
        </Button>

        {denyOnce === undefined || selected?.action === 'deny' ? null : (
          <Button
            htmlType="button"
            data-answer-reject
            onClick={() => props.onAction({ kind: 'candidate', candidateId: denyOnce.id })}
          >
            拒绝本次
          </Button>
        )}

        <Button
          htmlType="button"
          data-answer-cancel
          title="结束本次审批，操作不会执行"
          onClick={() => props.onAction({ kind: 'cancel' })}
        >
          取消审批
        </Button>
      </footer>
    </section>
  );
}
