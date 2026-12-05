/**
 * 请求帧 ↔ 应答面（tasks 第 4 节）。
 *
 * 与 `translate.ts` 同一条界线：**这里是全包唯一认识"审批四态"协议形态的地方**，
 * 渲染层只见得到自己那套 `PromptView` / `PromptAnswer`。
 *
 * 一条贯穿本文件的规矩：**「不可用」不是「拒绝」。**
 *
 * 「不可用」说的是**没有可用的应答通道**（非交互模式、无人值守），
 * 「拒绝」说的是**问过了，被否了**。把两者合并，非交互环境就永远表现得像被人否决，
 * 调用方也就无从选择"降级执行"或"挂起等人"。因此本文件里凡是产出应答的地方，
 * 都必须显式说明自己产出的是哪一种，绝不存在"没通道就当拒绝"的默认路径。
 *
 * 未知请求类型走的也是「不可用」而不是「拒绝」：本端确实**没有**能处置它的通道，
 * 这正是那个词的准确含义（协议 `requests.ts` 明写了这条退路）。
 */
import type {
  AgentRequest,
  ApprovalDecision,
  BoundaryViolation,
  InputRequest,
  PermissionRequest,
  ApprovalCandidate,
  ApprovalMatcher,
  ReplyPayload,
  RequestFrame,
} from '@topos/core/protocol';

import { BOUNDARY_KINDS } from '../render/types.js';
import type {
  BoundaryKind,
  BoundaryView,
  ApprovalCandidateView,
  PromptAnswer,
  PromptBody,
  PromptOutcome,
  PromptView,
} from '../render/types.js';

/** 协议边界类别 → 呈现类别。认不出的落到 `other`，降级呈现而不是丢掉整次审批。 */
const BOUNDARY_KIND_MAP: Readonly<Record<string, BoundaryKind>> = {
  'command.exact': 'command-exact',
  'path.changed': 'path-changed',
  'tool.side-effect': 'tool-side-effect',
  'tool.unknown-side-effect': 'tool-unknown-side-effect',
  'path.outside': 'path-outside',
  'network.egress': 'network-egress',
  'delete.bulk': 'delete-bulk',
  'host.tool': 'host-tool',
  quota: 'quota',
};

function boundaryKindOf(kind: string): BoundaryKind {
  const mapped = BOUNDARY_KIND_MAP[kind];
  return mapped !== undefined && (BOUNDARY_KINDS as readonly string[]).includes(mapped)
    ? mapped
    : 'other';
}

/**
 * 五种边界各自的**主对象与次要事实**。
 *
 * 刻意不在这里拼句子：协议明说界面无需解析自由文本即可渲染，
 * 把结构压成一句话等于在翻译层把它又拆回去。排版是 `render/prompt.tsx` 的事。
 */
function subjectOf(violation: BoundaryViolation): { subject: string; detail: string | undefined } {
  switch (violation.kind) {
    case 'command.exact':
      return {
        subject: violation.command,
        detail: `${violation.shell} · ${violation.cwd} · ${violation.sandboxMode}`,
      };
    case 'path.changed':
      return { subject: violation.currentPath, detail: violation.approvedPath };
    case 'tool.side-effect':
      return { subject: violation.tool, detail: violation.effect };
    case 'tool.unknown-side-effect':
      return { subject: violation.tool, detail: violation.inputHash };
    case 'path.outside':
      return { subject: violation.path, detail: violation.workspaceRoot };
    case 'network.egress':
      return {
        subject: violation.host,
        detail: violation.port === undefined ? violation.protocol : String(violation.port),
      };
    case 'delete.bulk':
      return {
        subject: violation.root ?? violation.paths[0] ?? '',
        detail: String(violation.count),
      };
    case 'host.tool':
      return { subject: violation.tool, detail: violation.address ?? violation.scope };
    case 'quota':
      return {
        subject: violation.resource,
        detail: `${violation.requested}/${violation.limit}`,
      };
    default:
      return { subject: '', detail: undefined };
  }
}

export function boundaryViewOf(violation: BoundaryViolation): BoundaryView {
  const { subject, detail } = subjectOf(violation);
  return {
    kind: boundaryKindOf(violation.kind),
    subject,
    detail,
    access:
      violation.kind === 'path.outside' || violation.kind === 'path.changed'
        ? violation.access
        : undefined,
    enforcedBy: violation.enforcedBy,
  };
}

function approvalBodyOf(request: PermissionRequest): Extract<PromptBody, { kind: 'approval' }> {
  return {
    command: request.command,
    kind: 'approval',
    boundary: boundaryViewOf(request.violation),
    toolName: request.toolName,
    callId: request.callId,
    candidates: (request.candidates ?? []).flatMap((candidate) => {
      const view = approvalCandidateViewOf(candidate);
      return view === undefined ? [] : [view];
    }),
    ...(request.approvalMode === undefined ? {} : { approvalMode: request.approvalMode }),
    ...(request.approvalModeSource === undefined
      ? {}
      : { approvalModeSource: request.approvalModeSource }),
    ...(request.target === undefined ? {} : { target: targetSummaryOf(request.target) }),
    ...(request.action === undefined ? {} : { action: request.action }),
  };
}

const CANDIDATE_PRESENTATION = {
  'allow:call': { key: 'a', label: '允许一次', choice: 'allow' },
  'allow:session': { key: 't', label: '本次任务期间允许此类操作', choice: 'allow-session' },
  'allow:workspace': { key: 'w', label: '当前工作区始终允许此类操作', choice: 'allow-workspace' },
  'deny:call': { key: 'd', label: '拒绝本次', choice: 'reject' },
  'deny:session': { key: 'r', label: '本次任务期间拒绝此类操作', choice: 'reject' },
  'deny:workspace': { key: 'x', label: '在当前工作区始终拒绝此类操作', choice: 'deny-workspace' },
} as const;

function approvalCandidateViewOf(candidate: ApprovalCandidate): ApprovalCandidateView | undefined {
  const key = `${candidate.action}:${candidate.scope}` as keyof typeof CANDIDATE_PRESENTATION;
  const view = CANDIDATE_PRESENTATION[key];
  const knownKinds = [
    'path',
    'command',
    'command-pattern',
    'network',
    'external-tool',
    'bulk-delete',
    'quota',
    'exact-call',
  ];
  if (
    view === undefined ||
    (candidate.matcher !== undefined && !knownKinds.includes(candidate.matcher.kind))
  ) {
    return undefined;
  }
  const range = {
    scope: candidate.scope,
    ...(candidate.matcher === undefined
      ? {}
      : {
          target:
            targetSummaryOf(candidate.matcher) +
            (candidate.matcher.kind === 'path' && candidate.scope !== 'call' ? '，包含子目录' : ''),
        }),
  };
  const serviceWide =
    candidate.action === 'allow' &&
    candidate.scope === 'workspace' &&
    candidate.matcher?.kind === 'external-tool' &&
    candidate.matcher.service !== undefined &&
    candidate.matcher.tool === undefined;
  if (serviceWide) {
    return {
      id: candidate.id,
      key: 's',
      label: '当前工作区始终允许整项服务',
      ...range,
      choice: 'allow-workspace',
      decision: 'allowed-once',
    };
  }
  const pattern = candidate.matcher?.kind === 'command-pattern';
  let patternKey = candidate.scope === 'session' ? 'g' : 'p';
  if (candidate.action === 'deny') {
    patternKey = 'z';
  }
  return {
    id: candidate.id,
    key: pattern ? patternKey : view.key,
    label: pattern ? view.label.replace('此类操作', '匹配命令') : view.label,
    ...range,
    choice: view.choice,
    decision: candidate.action === 'allow' ? 'allowed-once' : 'rejected',
  };
}

function targetSummaryOf(target: ApprovalMatcher): string {
  if (target.kind === 'command-pattern') {
    return `${target.patterns.join(' / ')} · ${target.shell} · ${target.cwd} · ${target.sandboxMode}；每个子命令分别匹配，不限制参数中的文件路径`;
  }
  if (target.kind === 'path') {
    return `${target.access === 'read' ? '读取' : '写入'} · ${target.root}`;
  }
  if (target.kind === 'command') {
    return `${target.shell} · ${target.cwd} · ${target.sandboxMode} · SHA-256 ${target.commandHash}`;
  }
  if (target.kind === 'network') {
    return `${target.protocol}://${target.host}:${target.port}`;
  }
  if (target.kind === 'external-tool') {
    return [target.provider, target.service, target.tool ?? '整项服务'].filter(Boolean).join(' · ');
  }
  if (target.kind === 'bulk-delete') {
    return `${target.root} · 最多 ${target.maxCount} 项`;
  }
  if (target.kind === 'quota') {
    return `${target.resource} · 上限 ${target.max}`;
  }
  if (target.kind === 'tool') {
    return `${target.toolId} · 沙箱 ${target.sandboxMode}`;
  }
  return `${target.toolId} · SHA-256 ${target.inputHash}`;
}

function inputBodyOf(request: InputRequest): PromptBody {
  return {
    kind: 'input',
    question: request.prompt,
    ...(request.url === undefined ? {} : { url: request.url }),
    choices: (request.choices ?? []).map((choice) => ({ id: choice.id, label: choice.label })),
    allowCustom: request.allowCustom ?? false,
    multiple: request.multiple ?? false,
    multiline: request.multiline ?? false,
    defaultValue: request.defaultValue,
  };
}

/**
 * 一个请求帧的处置结论。
 *
 * `unsupported` 单列而不是硬渲染成一道选择题：把一个本端不认识的请求画成
 * 「[a] 允许 [d] 拒绝」，用户按下的那个键会被当成对**另一件事**的答复。
 */
export type RequestAdmission =
  | { readonly verdict: 'prompt'; readonly prompt: PromptView }
  | {
      readonly verdict: 'unsupported';
      readonly id: string;
      readonly unknownType: string;
      /** 立即回送的应答：**不可用**，因为本端确实没有能处置它的通道。 */
      readonly reply: ReplyPayload;
    };

export function admitRequest(frame: RequestFrame): RequestAdmission {
  const request: AgentRequest = frame.request;
  if (request.type === 'permission') {
    const body = approvalBodyOf(request);
    if (request.candidates !== undefined && body.candidates?.length === 0) {
      return {
        verdict: 'unsupported',
        id: frame.id,
        unknownType: 'permission.candidates',
        reply: { type: 'permission', decision: 'unavailable' },
      };
    }
    return { verdict: 'prompt', prompt: { id: frame.id, body } };
  }
  if (request.type === 'input') {
    return { verdict: 'prompt', prompt: { id: frame.id, body: inputBodyOf(request) } };
  }
  return {
    verdict: 'unsupported',
    id: frame.id,
    unknownType: request.unknownType,
    reply: { type: 'input', outcome: 'unavailable' },
  };
}

/** 三个可按结局 → 协议裁决。`unavailable` 不在其中，它不是用户按得出来的。 */
const DECISION_MAP: Readonly<Record<string, ApprovalDecision>> = {
  allow: 'allowed-once',
  reject: 'rejected',
  cancel: 'cancelled',
};

/** 呈现层的答案 → 协议应答载荷。 */
export function replyPayloadOf(body: PromptBody, answer: PromptAnswer): ReplyPayload {
  if (body.kind === 'approval' && answer.kind === 'approval') {
    if (answer.candidateId !== undefined) {
      const candidate = body.candidates?.find((one) => one.id === answer.candidateId);
      return candidate === undefined || candidate.choice !== answer.choice
        ? { type: 'permission', decision: 'cancelled' }
        : {
            type: 'permission',
            decision: candidate.decision,
            candidateId: candidate.id,
          };
    }
    return { type: 'permission', decision: DECISION_MAP[answer.choice] ?? 'cancelled' };
  }
  if (body.kind === 'input' && answer.kind === 'input') {
    return inputReplyOf(answer);
  }
  // 答案与请求对不上号（键位串台、实现写错）：一律按取消处置。
  // 一个串台的"同意"比没有审批更危险，因此这条分支只许往安全的方向倒。
  return body.kind === 'approval'
    ? { type: 'permission', decision: 'cancelled' }
    : { type: 'input', outcome: 'cancelled' };
}

function inputReplyOf(answer: Extract<PromptAnswer, { kind: 'input' }>): ReplyPayload {
  if (answer.outcome !== 'answered') {
    return { type: 'input', outcome: 'cancelled' };
  }
  return {
    type: 'input',
    outcome: 'answered',
    ...(answer.value === undefined ? {} : { value: answer.value }),
    ...(answer.choiceId === undefined ? {} : { choiceId: answer.choiceId }),
    ...(answer.choiceIds === undefined ? {} : { choiceIds: answer.choiceIds }),
  };
}

/**
 * **没有应答通道**时的应答。非交互模式走的就是这一条。
 *
 * 它与「拒绝」在协议层就是两个值，这里绝不允许出现把 `unavailable` 换成
 * `rejected` 的"简化"——那正是四态设计要防的事。
 */
export function unavailableReplyOf(body: PromptBody): ReplyPayload {
  return body.kind === 'approval'
    ? { type: 'permission', decision: 'unavailable' }
    : { type: 'input', outcome: 'unavailable' };
}

const APPROVAL_OUTCOME_MAP: Readonly<Record<ApprovalDecision, PromptOutcome>> = {
  'allowed-once': 'allowed',
  rejected: 'rejected',
  cancelled: 'cancelled',
  unavailable: 'unavailable',
};

/** 应答载荷 → 呈现结局。四态一一对应，**没有任何一对被合并**。 */
export function promptOutcomeOf(payload: ReplyPayload): PromptOutcome {
  if (payload.type === 'permission') {
    return APPROVAL_OUTCOME_MAP[payload.decision] ?? 'cancelled';
  }
  if (payload.outcome === 'answered') {
    return 'answered';
  }
  return payload.outcome === 'unavailable' ? 'unavailable' : 'cancelled';
}

/** 应答里可回看的正文：自由输入的答案，或选中的选项 id。 */
export function replyDetailOf(payload: ReplyPayload): string | undefined {
  if (payload.type !== 'input') {
    return undefined;
  }
  return payload.value ?? payload.choiceId;
}
