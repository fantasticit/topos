/**
 * **Codex app-server 的握手与 thread 参数、轮次结算**：每轮一个进程那条路（`codex.ts`）与常驻宿主
 * （`codex-host.ts` / `codex-thread.ts`）共用，档位映射只有这一处。
 *
 * 字段出处（`research/codex-schema`，codex-cli 0.171.0）：
 *  - `initialize`：`v1/InitializeParams.json` 必填 `clientInfo`（:71/:75），其内必填 `name`、`version`
 *    （:6/:12/:16），`capabilities.experimentalApi`（:22）。
 *  - `thread/start`：`v2/ThreadStartParams.json` 的 `approvalPolicy`:236、`approvalsReviewer`:246、
 *    `config`:260、`cwd`:264、`model`:273、`sandbox`:290。
 *  - `thread/resume`：`v2/ThreadResumeParams.json` 的同名字段（:1222/:1232/:1246/:1250/:1260/:1278）与
 *    必填 `threadId`（:1291/:1295）。
 */
import { failureDetail } from './provider-error.js';
import type { ExternalAccess, ProviderResult, ProviderTurn } from '../ports.js';
import type { CodexEvents } from './codex-events.js';
import type { EventDelivery } from './shared.js';

export const CODEX_INITIALIZE = Object.freeze({
  clientInfo: { name: 'topos', title: 'Topos', version: '0.0.1' },
  capabilities: { experimentalApi: false },
});

/**
 * 档位 → Codex 的 `sandbox`。见 {@link ExternalAccess}；不给即最宽那一档。
 *
 * 三个字面量与协议 schema 里的 `SandboxMode` 枚举逐字一致
 * （`read-only` / `workspace-write` / `danger-full-access`，本机
 * `codex app-server generate-json-schema` 实测）。
 */
function codexSandbox(access: ExternalAccess | undefined): string {
  if (access === undefined || access.level === 'full') {
    return 'danger-full-access';
  }
  return access.level;
}

/**
 * 越界询问档经宿主审批卡（P3-C）：要有申请端口（只有本插件认领的引擎会话有）、不是摘要轮次、
 * 且是 `workspace-write` 的非自动档。自动档是否会有请求交给人待 12-03 实测（`slices/p3-e.md` §3），
 * 此前不接宿主卡；完全放行与只读档不在此列。
 */
export function codexAsksHost(turn: ProviderTurn): boolean {
  return (
    turn.permission !== undefined &&
    turn.access?.level === 'workspace-write' &&
    turn.access.nativeReview !== true
  );
}

/**
 * 越界之后怎么办。缺省 `never`：越界由沙箱直接拒绝，不产生审批请求（没有审批卡可出的轮次，例如
 * 召唤、成员任务、命令行）。
 *
 * - 越界询问档且本轮能经宿主出卡（{@link codexAsksHost}）：`on-request` + `approvalsReviewer: user`，
 *   让 Codex 在越界时发审批请求、交给人审（`slices/p3-plan.md` §3.3；与录制
 *   `codex-approval-1796131732324.jsonl:7` 的 `thread/start` 逐项一致）。
 * - 「自动」档交给 Codex 自带的审查器：`approvalsReviewer: auto_review` 只审「审批请求」，而
 *   `never` 下根本不会产生审批请求（schema `ApprovalsReviewer` 的说明），所以这一档必须配
 *   `on-request`——与录制 `codex-auto-1796131969181.jsonl` 实测被接受的组合逐项一致。审查器判为
 *   仍需人确认的请求到达本插件时回拒绝（是否接宿主卡待 12-03 实测，`slices/p3-e.md` §3）。
 *
 * 枚举出处：`v2/ThreadStartParams.json` `AskForApproval`:16（`untrusted|on-request|never`）、
 * `ApprovalsReviewer`:10（`user|auto_review|guardian_subagent`），字段 `approvalPolicy`:236、
 * `approvalsReviewer`:246。
 */
function codexApproval(turn: ProviderTurn): {
  readonly approvalPolicy: string;
  readonly approvalsReviewer?: string;
} {
  const access = turn.access;
  if (access?.level === 'workspace-write' && access.nativeReview === true) {
    return { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' };
  }
  return codexAsksHost(turn)
    ? { approvalPolicy: 'on-request', approvalsReviewer: 'user' }
    : { approvalPolicy: 'never' };
}

/**
 * **cwd 之外还够得着哪些，走配置覆盖。**
 *
 * `ThreadStartParams` 上没有这样一个字段，但它有 `config`
 * （`additionalProperties: true`，等价于命令行 `-c` 的点路径覆盖），而
 * `SandboxWorkspaceWrite.writable_roots` 收的正是一份目录清单——两者都在本机生成的
 * 协议 schema 里核对过。
 *
 * **只在可写档下给**：只读档整盘可读、放行档没有限制，那两档写了也只是噪音，
 * 而噪音会让后来的人以为这一格在那两档上也起作用。
 */
function codexWorkspaceConfig(access: ExternalAccess | undefined): {
  readonly config?: Record<string, unknown>;
} {
  const roots = access?.extraDirs ?? [];
  if (access?.level !== 'workspace-write' || (roots.length === 0 && !access.allowNetwork)) {
    return {};
  }
  return {
    config: {
      sandbox_workspace_write: {
        ...(roots.length === 0 ? {} : { writable_roots: [...roots] }),
        ...(access.allowNetwork ? { network_access: true } : {}),
      },
    },
  };
}

/** `thread/start` / `thread/resume` 共用的 thread 级参数。 */
export function codexThreadParams(turn: ProviderTurn): {
  readonly cwd: string;
  readonly sandbox: string;
  readonly approvalPolicy: string;
  readonly approvalsReviewer?: string;
  readonly config?: Record<string, unknown>;
  readonly model?: string;
  readonly developerInstructions?: string;
} {
  return {
    cwd: turn.cwd,
    ...codexApproval(turn),
    /*
     * **档位与 Codex 自己那三档一一对应**（`read-only` / `workspace-write` /
     * `danger-full-access`）。引擎会话总会按档位显式给出。
     */
    sandbox: codexSandbox(turn.access),
    ...codexWorkspaceConfig(turn.access),
    ...(turn.profile.model === undefined ? {} : { model: turn.profile.model }),
    // 会话召唤的人格原样作为开发者指令（`ThreadStartParams` / `ThreadResumeParams` 的 `developerInstructions`）。
    ...(turn.instructions === undefined ? {} : { developerInstructions: turn.instructions }),
  };
}

/** 模型目录里按模型名找默认推理档（`v2/ModelListResponse.json` 的 `defaultReasoningEffort`:61、`model`:91）。 */
export function defaultEffortOf(
  models: readonly Record<string, unknown>[],
  selected: string | undefined,
): string | undefined {
  if (selected === undefined) {
    return undefined;
  }
  const model = models.find((item) => item.model === selected || item.id === selected);
  return typeof model?.defaultReasoningEffort === 'string'
    ? model.defaultReasoningEffort
    : undefined;
}

/** 轮次收尾：失败补上可读详情，按序交出错误与终态，并交回结果。 */
export async function settleCodex(
  delivery: EventDelivery,
  events: CodexEvents,
  status: ProviderResult['status'],
  diagnostics: string,
): Promise<ProviderResult> {
  if (status === 'failed') {
    events.error = failureDetail(
      events.error,
      diagnostics,
      'Codex 未返回成功结果，请检查程序版本与登录状态后重试。',
    );
  }
  const cause = status === 'failed' ? events.errorCause : undefined;
  if (events.error !== undefined) {
    delivery.emit({
      kind: 'error',
      message: events.error,
      ...(cause === undefined ? {} : { cause }),
    });
  }
  delivery.emit({ kind: 'terminal', status });
  await delivery.flush();
  return {
    status,
    ...(events.usage ? { usage: events.usage } : {}),
    ...(events.threadId === undefined ? {} : { sessionId: events.threadId }),
    ...(events.error === undefined ? {} : { error: events.error }),
    ...(cause === undefined ? {} : { cause }),
  };
}
