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
import { providerEnvironment, type EventDelivery } from './shared.js';
import { TOOL_BRIDGE_SERVER } from './tool-bridge.js';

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
function codexWorkspaceConfig(access: ExternalAccess | undefined): Record<string, unknown> {
  const roots = access?.extraDirs ?? [];
  if (access?.level !== 'workspace-write' || (roots.length === 0 && !access.allowNetwork)) {
    return {};
  }
  return {
    sandbox_workspace_write: {
      ...(roots.length === 0 ? {} : { writable_roots: [...roots] }),
      ...(access.allowNetwork ? { network_access: true } : {}),
    },
  };
}

/** 本机工具桥上这条会话的入口（`codex-tool-bridge.ts`）：地址带会话的路径段，令牌另走请求头。 */
export interface CodexToolEndpoint {
  readonly url: string;
  readonly token: string;
}

/**
 * 一次工具调用 Codex 最多等多久（秒）。调用停在平台审批卡上时由人决定何时结束，所以要比平台的
 * 审批等待长；实测这一格在 0.171.0 上生效（到点即判该调用失败并撤回）。
 */
const TOOL_TIMEOUT_SEC = 600;

/**
 * **线程配置（等价于命令行 `-c` 的覆盖）**：至多三张表，全部嵌套写、每张表只出现一次、键里不带
 * 点号——带引号的点路径键会被悄悄接受却不生效，同一张表混用两种写法时谁生效不确定
 * （`research/spike-engines.md` §4.4 实测）。
 *
 *  - `plugins`：引擎自带的电脑操作无条件关（已裁决）。
 *  - `mcp_servers`：只在这一轮挂了工具桥时给。`default_tools_approval_mode: approve` 让引擎这一层
 *    对本服务不征询、不代审、不拦截，审批只剩平台闸门一道。线程配置是叠在用户配置之上的一层，
 *    嵌套表按键合并：用户 `config.toml` 里自己的服务照常保留（`spike-engines.md` §4.4 的
 *    mixed-forms 实测：用户的 `node_repl` 与线程级注入的服务并存）。用户若也配了同名的
 *    `topos_tools`，这里给出的几格覆盖它的同名格——以工具桥为准；但用户那一项若是另一种传输
 *    （例如 `command`），两种传输并存会让这一轮 `thread/start` 报错，这一情形没有实测。
 */
function codexConfig(
  access: ExternalAccess | undefined,
  endpoint: CodexToolEndpoint | undefined,
): Record<string, unknown> {
  return {
    ...codexWorkspaceConfig(access),
    plugins: { 'unified-computer-use@openai-bundled': { enabled: false } },
    ...(endpoint === undefined
      ? {}
      : {
          mcp_servers: {
            [TOOL_BRIDGE_SERVER]: {
              url: endpoint.url,
              http_headers: { authorization: `Bearer ${endpoint.token}` },
              default_tools_approval_mode: 'approve',
              tool_timeout_sec: TOOL_TIMEOUT_SEC,
            },
          },
        }),
  };
}

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost'];

function withLoopback(value: string | undefined): string {
  const listed = (value ?? '').split(',').map((host) => host.trim());
  const missing = LOOPBACK_HOSTS.filter((host) => !listed.includes(host));
  return [...(value === undefined || value === '' ? [] : [value]), ...missing].join(',');
}

/**
 * **常驻 app-server 的环境**：在共用的清理之上，让它连本机回环地址时不走代理。Codex 的 HTTP 客户端
 * 会读系统代理却不认系统的例外清单，只认 `NO_PROXY`——不设的话，开着系统代理的机器上它永远连
 * 不上本机工具桥（`research/spike-engines.md` §1.4 实测）。大小写两个键都给；用户已有的值保留，
 * 只在其后追加；用户只设了其中一个时另一个沿用它。
 */
export function codexEnvironment(
  env: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const result = providerEnvironment(env);
  return {
    ...result,
    NO_PROXY: withLoopback(result.NO_PROXY ?? result.no_proxy),
    no_proxy: withLoopback(result.no_proxy ?? result.NO_PROXY),
  };
}

/** `thread/start` / `thread/resume` 共用的 thread 级参数。`endpoint` 只在这一轮挂了工具桥时给。 */
export function codexThreadParams(
  turn: ProviderTurn,
  endpoint?: CodexToolEndpoint,
): {
  readonly cwd: string;
  readonly sandbox: string;
  readonly approvalPolicy: string;
  readonly approvalsReviewer?: string;
  readonly config: Record<string, unknown>;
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
    config: codexConfig(turn.access, endpoint),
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
