/**
 * **Codex app-server 的原生审批请求 → 平台审批卡（P3-C）。**
 *
 * 只做归一，不替宿主裁决（`slices/p3-plan.md` §3.1）。常驻宿主（`codex-host.ts`）已核对请求属于本代、
 * 已登记的 thread、且是该 thread 当前在跑的轮次；撤回（`serverRequest/resolved`、进程退役）中止
 * `signal`，中止后的答复宿主一律不发。字段与决定值出处（`research/codex-schema`，codex-cli 0.171.0）：
 *
 *  - 方法：`ServerRequest.json` 命令审批 :1399、文件变更 :1418、扩权 :1475、向用户提问 :1437、
 *    扩展服务征询 :1456。
 *  - 命令审批参数 `CommandExecutionRequestApprovalParams.json`：`approvalId`:418（普通执行为 null，
 *    同一 item 下多次回调时区分）、`command`:422（可为 null）、`cwd`:433、`itemId`:449、`kind`:452
 *    （缺省 `command`:458；枚举 `command|writeStdin`:214，`humanCommand`:219 需要我们未声明的
 *    `requiredHumanApproval` 能力）、`networkApprovalContext`:461（`{host, protocol}`:386–393）。
 *  - 文件变更参数 `FileChangeRequestApprovalParams.json`：`grantRoot`:4（[UNSTABLE] 请求本会话剩余
 *    时间写该根，属于更大范围）。
 *  - 答复：`CommandExecutionRequestApprovalResponse.json` / `FileChangeRequestApprovalResponse.json`
 *    的 `decision`。用 `accept`（本次）、`acceptForSession`（E1：平台答复范围为本会话时，即用户选了
 *    「本次任务期间」或此前选过；只发生在目标稳定的命令与网络审批上，平台对逐次入参摘要的目标不给
 *    会话级候选，所以文件变更永远只回 `accept`）与 `decline`（拒绝本次、回合继续）；**不用** `cancel`
 *    （会中断回合）、`acceptWithExecpolicyAmendment`、`applyNetworkPolicyAmendment`（长期规则）。
 *  - 执行终态：`v2/ItemCompletedNotification.json` 的 `commandExecution`（`status`、`exitCode`:999）
 *    与 `fileChange`（`status`），状态枚举 `CommandExecutionStatus`:324 / `PatchApplyStatus`:706。
 *
 * 已批取舍（`specs/engine/boundary.md`「P3 取舍」）：取消审批 = 拒绝本步、模型继续本轮，所以取消、
 * 超时、拒绝、不可用一律回 `decline`；只能申请更大范围（扩权、带 `grantRoot` 的文件变更、
 * `humanCommand`）直接拒绝、不出卡。扩展服务征询与向用户提问经平台提问卡作答（E5，
 * `codex-questions.ts`），不在本文件的审批映射里。
 */
import type { PluginPermissionAnswer } from '@topos/plugin-node-api';

import type { ProviderPermissionRequest } from '../ports.js';
import type { CodexServerRequest, CodexServerRequestHandler } from './codex-host.js';
import { codexQuestionAnswer } from './codex-questions.js';
import { protocolAnswer, type ServerAnswer } from './json-rpc.js';
import { APPROVED_PERMISSION_TITLES } from './permission-titles.js';
import { record } from './shared.js';

const COMMAND_APPROVAL = 'item/commandExecution/requestApproval';
const FILE_CHANGE_APPROVAL = 'item/fileChange/requestApproval';

type Category = ProviderPermissionRequest['category'];
type Violation = ProviderPermissionRequest['violation'];

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function sideEffect(category: Category, effect: 'process' | 'write'): Violation {
  // `tool` 会显示在卡片的目标行，所以用已批准的标题，不用协议方法名。
  return { kind: 'tool.side-effect', tool: APPROVED_PERMISSION_TITLES[category], effect };
}

/** 命令审批 → 类别与越界；`humanCommand` 与认不出的 kind 交回 `undefined`（直接拒绝）。 */
function commandOf(request: CodexServerRequest): readonly [Category, Violation] | undefined {
  const params = request.params;
  const kind = params.kind ?? 'command';
  if (kind === 'writeStdin') {
    return ['command-input', sideEffect('command-input', 'process')];
  }
  if (kind !== 'command') {
    return undefined;
  }
  const network = record(params.networkApprovalContext);
  const host = text(network.host);
  if (host !== undefined) {
    const protocol = text(network.protocol);
    return [
      'network',
      { kind: 'network.egress', host, ...(protocol === undefined ? {} : { protocol }) },
    ];
  }
  const command = text(params.command);
  if (command === undefined) {
    return ['command', sideEffect('command', 'process')];
  }
  // shell 与沙箱档由宿主按系统与任务填写，这里给的不作数（`plugin-session-permission.ts`）。
  return [
    'command',
    {
      kind: 'command.exact',
      command,
      cwd: text(params.cwd) ?? request.cwd,
      shell: 'bash',
      sandboxMode: 'workspace-write',
    },
  ];
}

function classify(request: CodexServerRequest): readonly [Category, Violation] | undefined {
  if (request.method === COMMAND_APPROVAL) {
    return commandOf(request);
  }
  if (request.method === FILE_CHANGE_APPROVAL) {
    const grantRoot = request.params.grantRoot;
    return grantRoot === undefined || grantRoot === null
      ? ['file-write', sideEffect('file-write', 'write')]
      : undefined;
  }
  return undefined;
}

function callIdOf(request: CodexServerRequest): string {
  const approvalId = text(request.params.approvalId);
  const base = `${String(request.generation)}:${request.threadId}:${String(request.params.itemId)}`;
  return approvalId === undefined ? base : `${base}:${approvalId}`;
}

/** 归一；不该出卡的请求（更大范围、提问、未知方法）交回 `undefined`。 */
export function codexPermissionRequest(
  request: CodexServerRequest,
): ProviderPermissionRequest | undefined {
  const classified = classify(request);
  if (classified === undefined) {
    return undefined;
  }
  const [category, violation] = classified;
  return {
    callId: callIdOf(request),
    toolName: APPROVED_PERMISSION_TITLES[category],
    category,
    input: request.params,
    violation,
  };
}

/**
 * 放行回 `accept`，范围是本会话时回 `acceptForSession`（引擎把同一命令记进本会话的免询缓存，与平台
 * 那条会话级授权同一目标）；其余（拒绝、取消、超时、不可用）都回 `decline`，回合继续。
 */
export function codexDecision(answer: PluginPermissionAnswer): ServerAnswer {
  if (answer.decision !== 'allowed-once') {
    return { result: { decision: 'decline' } };
  }
  return { result: { decision: answer.scope === 'session' ? 'acceptForSession' : 'accept' } };
}

function itemKey(generation: number, threadId: string, itemId: unknown): string {
  return JSON.stringify([generation, threadId, String(itemId)]);
}

/** 放行后的执行结果：按 `item/completed` 把该 item 的终态回报进平台执行记录，每个答复只报一次。 */
export class CodexExecutions {
  private readonly allowed = new Map<string, PluginPermissionAnswer[]>();

  public remember(request: CodexServerRequest, answer: PluginPermissionAnswer): void {
    if (answer.decision !== 'allowed-once') {
      return;
    }
    const key = itemKey(request.generation, request.threadId, request.params.itemId);
    this.allowed.set(key, [...(this.allowed.get(key) ?? []), answer]);
  }

  public observe(
    generation: number,
    threadId: string,
    method: string,
    params: Record<string, unknown>,
  ): void {
    if (method !== 'item/completed' || this.allowed.size === 0) {
      return;
    }
    const item = record(params.item);
    const key = itemKey(generation, threadId, item.id);
    const answers = this.allowed.get(key);
    if (answers === undefined) {
      return;
    }
    this.allowed.delete(key);
    const exitCode = typeof item.exitCode === 'number' ? item.exitCode : undefined;
    const ok = item.status === 'completed' && (exitCode === undefined || exitCode === 0);
    for (const answer of answers) {
      void answer
        .recordExecution({ ok, ...(exitCode === undefined ? {} : { exitCode }) })
        .catch(() => undefined);
    }
  }

  /** thread 所在的一代退役：拿不到终态的放行不再等（执行记录如实缺席）。 */
  public forget(generation: number, threadId: string): void {
    for (const key of [...this.allowed.keys()]) {
      const [owner, thread] = JSON.parse(key) as [number, string];
      if (owner === generation && thread === threadId) {
        this.allowed.delete(key);
      }
    }
  }
}

/**
 * 常驻宿主的缺省原生请求处理器。提问类先交 `codex-questions.ts`；没有申请端口（只读、自动、完全放行档，召唤与成员任务）或会话已不归
 * 本插件时按协议拒绝、不出卡；端口抛错（端口失效、归属已失、形状不合法）同样拒绝；撤回后交回
 * `undefined`，不回复。
 */
export function codexServerRequests(executions?: CodexExecutions): CodexServerRequestHandler {
  return async (request) => {
    const question = codexQuestionAnswer(request);
    if (question !== undefined) {
      const answer = await question;
      return request.signal.aborted ? undefined : answer;
    }
    const asked = codexPermissionRequest(request);
    const port = request.permission;
    if (asked === undefined || port === undefined || !port.owned()) {
      return protocolAnswer(request.method);
    }
    try {
      const answer = await port.ask(asked, request.signal);
      if (request.signal.aborted) {
        return undefined;
      }
      executions?.remember(request, answer);
      return codexDecision(answer);
    } catch {
      return request.signal.aborted ? undefined : protocolAnswer(request.method);
    }
  };
}
