/**
 * **Claude Code 的原生权限请求 → 平台审批卡（P3-D）。**
 *
 * 只做归一，不替宿主裁决（`slices/p3-plan.md` §3.2）。字段出处是已装 SDK 0.3.333 的 `sdk.d.ts`：
 *
 *  - 回调 `CanUseTool(toolName, input, options)`（246–344 行）：`options.signal`、`blockedPath`、
 *    `mcpServer`、`toolUseID`、`requestId`。注释明言返回 `null` 会让工具**永久挂起**（240–244 行），
 *    所以这里每条路都给出答复。
 *  - 答复 `PermissionResult`（2723 行）：放行回 `{ behavior: 'allow', updatedInput }`，`updatedInput`
 *    是宿主冻结的那份入参；忽略 `suggestions`（命令前缀、整目录一类，比平台卡上写的范围更大）。
 *    `decisionClassification`（2679 行）：允许一次记 `user_temporary`，本会话授权记 `user_permanent`。
 *  - 平台答复范围是本会话（E1，用户选了「本次任务期间」或此前选过）时：命令类再回一条会话级的
 *    精确命令规则（`updatedPermissions`，`addRules` + `destination: 'session'`，`ruleContent` 是整条
 *    命令，与平台那条会话级授权同一目标），引擎在本会话里不再为同一命令来问；其余类别不回规则，
 *    原生侧仍会来问，由平台按会话级授权直接放行、不出卡——平台的路径、网络、服务目标与 Claude 的
 *    规则语法对不齐，硬翻译只会放大或缩小范围。
 *  - 其余结局一律 `deny` 且**不带 `interrupt`**：「取消审批」= 拒绝本步、模型继续本轮（P3 取舍），
 *    中断本轮用现有「停止」。
 *
 * 类别按已批标题映射（`copy-drafts-p1-p3.md` B 节）：Bash/PowerShell → 执行命令，Write/Edit/
 * NotebookEdit → 写入文件，WebFetch/WebSearch → 访问网络，`mcp__*` 与其余 → 调用工具。提问与流程类
 * 工具不是权限请求：AskUserQuestion 经平台提问卡作答（E5，`claude-questions.ts`）；ExitPlanMode、
 * EnterPlanMode 需要新文字（B 期），仍拒绝、不出卡。
 *
 * 已知且已接受的缺口（P3 取舍）：本机 Claude Code 的用户、项目配置里的预授权规则会让工具**不经**
 * `canUseTool` 直接执行（录制 `claude-preallowed-1796131894132.jsonl:188`），宿主卡因此不是总闸。
 */
import { createHash } from 'node:crypto';
import path from 'node:path';

import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import type { PluginPermissionAnswer } from '@topos/plugin-node-api';

import type { ProviderPermissionPort, ProviderPermissionRequest, ProviderTurn } from '../ports.js';
import { CLAUDE_QUESTION_TOOL, askClaudeQuestions } from './claude-questions.js';
import { APPROVED_PERMISSION_TITLES as APPROVED_TITLES } from './permission-titles.js';

type Category = ProviderPermissionRequest['category'];
type Violation = ProviderPermissionRequest['violation'];

const COMMAND_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);
const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'NotebookEdit']);
const NETWORK_TOOLS: ReadonlySet<string> = new Set(['WebFetch', 'WebSearch']);
const QUESTION_TOOLS: ReadonlySet<string> = new Set([
  'AskUserQuestion',
  'ExitPlanMode',
  'EnterPlanMode',
]);

/**
 * 本插件自己拒绝时交给模型的说明（不出卡的那几条路）。工具结果会上屏，所以只用平台现有句子、
 * 不新增：分别与 core `approval-verdict.ts` 的 `ABORTED`、`NO_CHANNEL` 的 `modelText` 逐字相同。
 */
const REFUSED_UNOWNED = '本次操作未执行：运行已被中止，审批随之取消。';
const REFUSED_QUESTION =
  '本次操作未执行：当前运行无法向用户发起审批。重试无效，请告知用户在对话中直接运行该任务，或预先添加允许规则。';

export interface ClaudePermissionCall {
  readonly toolName: string;
  readonly input: Record<string, unknown>;
  readonly options: Parameters<CanUseTool>[2];
  /** 会话执行目录（工作区根）。 */
  readonly cwd: string;
  /** 本插件给常驻进程编的代号：关联键带上它，换进程后旧代的请求不会撞上新代。 */
  readonly generation: number;
}

/**
 * 何时经宿主询问：要有申请端口（只有被认领的引擎会话有），不是摘要轮次，且是 `workspace-write`
 * 的两档——越界询问（`acceptEdits`）与自动（原生 `auto`）。
 *
 * 自动档（P3-E）：原生分类器先裁决，**拿不准的才经 `canUseTool` 来问**（`sdk.d.ts` 2165 行），于是
 * 这一档兑现「由本机程序自动审查，必要时仍需确认」。冒烟实测（`slices/p3-e.md` §2）：经符号链接解析到
 * 工作区外的写入会来问；用户明确要求的工作区外写入与命令由分类器直接放行、不来问。
 * 完全放行不会询问；只读档 Claude 不声明。
 */
export function claudeAsksHost(turn: ProviderTurn): boolean {
  return turn.permission !== undefined && turn.access?.level === 'workspace-write';
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, path.resolve(root, target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** 写入：原生给了 `blockedPath`（如经符号链接解析到工作区外）或目标在工作区外时是越界写路径。 */
function fileWriteViolation(call: ClaudePermissionCall): Violation {
  const blocked = text(call.options.blockedPath);
  const target = blocked ?? text(call.input.file_path) ?? text(call.input.notebook_path);
  if (target !== undefined && (blocked !== undefined || !inside(call.cwd, target))) {
    return {
      kind: 'path.outside',
      path: path.resolve(call.cwd, target),
      workspaceRoot: call.cwd,
      access: 'write',
    };
  }
  return { kind: 'tool.side-effect', tool: call.toolName, effect: 'write' };
}

function networkViolation(call: ClaudePermissionCall): Violation {
  const url = text(call.input.url);
  let parsed: URL | undefined;
  try {
    parsed = url === undefined ? undefined : new URL(url);
  } catch {
    parsed = undefined;
  }
  if (parsed === undefined || parsed.hostname === '') {
    return { kind: 'tool.side-effect', tool: call.toolName, effect: 'external' };
  }
  return {
    kind: 'network.egress',
    host: parsed.hostname,
    protocol: parsed.protocol.replace(/:$/, ''),
    ...(parsed.port === '' ? {} : { port: Number(parsed.port) }),
  };
}

function inputHash(input: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(input) ?? '')
    .digest('hex');
}

/** 命令目标的 shell 与沙箱档由宿主按系统与任务填写，这里给的不作数（`plugin-session-permission.ts`）。 */
function classify(call: ClaudePermissionCall): readonly [Category, Violation] {
  const { toolName } = call;
  const command = text(call.input.command);
  if (COMMAND_TOOLS.has(toolName) && command !== undefined) {
    return [
      'command',
      {
        kind: 'command.exact',
        command,
        cwd: call.cwd,
        shell: 'bash',
        sandboxMode: 'workspace-write',
      },
    ];
  }
  if (FILE_WRITE_TOOLS.has(toolName)) {
    return ['file-write', fileWriteViolation(call)];
  }
  if (NETWORK_TOOLS.has(toolName)) {
    return ['network', networkViolation(call)];
  }
  if (toolName.startsWith('mcp__')) {
    // 服务名（`mcpServer.name`）按 SDK 注释是不可信文本，不进越界目标；工具全名已含服务键。
    return ['tool', { kind: 'host.tool', provider: 'mcp', tool: toolName }];
  }
  return [
    'tool',
    { kind: 'tool.unknown-side-effect', tool: toolName, inputHash: inputHash(call.input) },
  ];
}

/** 归一；提问与流程类工具返回 `undefined`（不是权限请求）。 */
export function claudePermissionRequest(
  call: ClaudePermissionCall,
): ProviderPermissionRequest | undefined {
  if (QUESTION_TOOLS.has(call.toolName)) {
    return undefined;
  }
  const [category, violation] = classify(call);
  return {
    callId: `${String(call.generation)}:${call.options.toolUseID}`,
    toolName: APPROVED_TITLES[category],
    category,
    input: call.input,
    violation,
  };
}

function deny(message: string): PermissionResult {
  return { behavior: 'deny', message };
}

/** 本会话授权的命令：回一条同一整条命令的会话级规则；其余类别不回（理由见文件头）。 */
function sessionRules(
  toolName: string,
  input: Record<string, unknown>,
): Pick<Extract<PermissionResult, { behavior: 'allow' }>, 'updatedPermissions'> {
  const command = text(input.command);
  if (!COMMAND_TOOLS.has(toolName) || command === undefined) {
    return {};
  }
  return {
    updatedPermissions: [
      {
        type: 'addRules',
        rules: [{ toolName, ruleContent: command }],
        behavior: 'allow',
        destination: 'session',
      },
    ],
  };
}

export function claudePermissionResult(
  answer: PluginPermissionAnswer,
  toolName = '',
): PermissionResult {
  if (answer.decision !== 'allowed-once') {
    return deny(answer.modelText);
  }
  const input = answer.input as Record<string, unknown>;
  if (answer.scope === 'session') {
    return {
      behavior: 'allow',
      updatedInput: input,
      ...sessionRules(toolName, input),
      decisionClassification: 'user_permanent',
    };
  }
  return { behavior: 'allow', updatedInput: input, decisionClassification: 'user_temporary' };
}

/** 放行后的执行结果：把对应 `toolUseID` 的工具结果回报进平台执行记录，只报一次。 */
export class ClaudeExecutions {
  private readonly allowed = new Map<string, PluginPermissionAnswer>();

  public remember(toolUseID: string, answer: PluginPermissionAnswer): void {
    if (answer.decision === 'allowed-once') {
      this.allowed.set(toolUseID, answer);
    }
  }

  public observe(message: Readonly<Record<string, unknown>>): void {
    if (message.type !== 'user' || this.allowed.size === 0) {
      return;
    }
    const content = (message.message as { content?: unknown } | undefined)?.content;
    for (const block of Array.isArray(content) ? content : []) {
      const result = block as { type?: unknown; tool_use_id?: unknown; is_error?: unknown };
      const answer =
        result.type === 'tool_result' ? this.allowed.get(String(result.tool_use_id)) : undefined;
      if (answer !== undefined) {
        this.allowed.delete(String(result.tool_use_id));
        void answer.recordExecution({ ok: result.is_error !== true }).catch(() => undefined);
      }
    }
  }
}

/**
 * 一次原生询问的全程：AskUserQuestion 经平台提问卡作答（`claude-questions.ts`）；流程类直接拒绝；
 * 没有端口或会话已不归本插件也拒绝、不出卡；其余交宿主，宿主抛错（端口失效、归属已失、形状不合法）
 * 同样拒绝。SDK 撤回（`options.signal`）原样交给宿主。
 */
export async function askClaudePermission(
  port: ProviderPermissionPort | undefined,
  call: ClaudePermissionCall,
  executions?: ClaudeExecutions,
): Promise<PermissionResult> {
  if (call.toolName === CLAUDE_QUESTION_TOOL) {
    return askClaudeQuestions(port, call.input, call.options.signal);
  }
  const request = claudePermissionRequest(call);
  if (request === undefined) {
    return deny(REFUSED_QUESTION);
  }
  if (port === undefined || !port.owned()) {
    return deny(REFUSED_UNOWNED);
  }
  try {
    const answer = await port.ask(request, call.options.signal);
    executions?.remember(call.options.toolUseID, answer);
    return claudePermissionResult(answer, call.toolName);
  } catch {
    return deny(REFUSED_UNOWNED);
  }
}
