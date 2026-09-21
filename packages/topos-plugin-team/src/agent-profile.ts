import { isSafePathSegment } from '@topos/core';

import { AGENT_EFFORTS, effortsFor, type AgentEffort } from './agent-effort.js';

/**
 * 本机命令行那几家。**定义搬去了 `local-agent-providers.ts`**：它要进浏览器包，
 * 而这个文件顶上引着 `@topos/core`（那条链通到 `node:path`）。这里原样转出，
 * 既有引用一个字都不用改。
 */
export { LOCAL_AGENT_PROVIDERS, type LocalAgentProvider } from './local-agent-providers.js';
/* 这个文件自己也按它拒收（`runtimeOf`），所以转出之外还要取进来。 */
import { LOCAL_AGENT_PROVIDERS, type LocalAgentProvider } from './local-agent-providers.js';

export interface ToposAgentRuntime {
  readonly kind: 'topos';
}

export interface LocalAgentRuntime {
  readonly kind: 'local-cli';
  readonly provider: LocalAgentProvider;
  readonly command: string;
  readonly version?: string | undefined;
}

export interface A2aAgentRuntime {
  readonly kind: 'a2a';
  readonly agentCardUrl: string;
  /** 只保存环境变量名；长期令牌不进入工作区文档。 */
  readonly bearerTokenEnv?: string | undefined;
}

export type AgentRuntime = ToposAgentRuntime | LocalAgentRuntime | A2aAgentRuntime;

export { AGENT_EFFORTS, effortsFor };
export type { AgentEffort };

export interface AgentProfile {
  readonly id: string;
  readonly displayName: string;
  readonly description: string;
  readonly instructions: string;
  /** 复用现有专家配置，决定内部运行时的工具边界。 */
  readonly expert: string;
  /**
   * 工具面。**只对 `topos` 运行方式成立**：外部 Agent（本机命令行、远程服务）带的是
   * 它自己进程里的工具，这份表对它一个字都不起作用，因此不会被抄进专家资产。
   */
  readonly tools: readonly string[];
  /**
   * 允许改动工作区里已有的文件。
   *
   * **是一个显式字段，不从 {@link tools} 反推**。反推在外部 Agent 上必然是错的：
   * 那份表是虚构的，而推出来的值决定本机 Agent 拿到哪一档权限
   * （`agent-delegate.ts` 的 `--permission-mode` / `-s`）——一份不起作用的数据，
   * 唯一的真实后果反倒是"能不能写文件"。
   */
  readonly writable: boolean;
  /**
   * 这一位的头像，**相对档案目录**（`avatars/<id>.<ext>`）。取字节走头像那条读取路径。
   *
   * 出的是路径不是字节：随仓 41 张头像共约 10 MB，随清单一起发会把"列一下目录"
   * 变成一次十兆的传输（`summon.ts` 上 `SummonListing.avatar` 那段理由）。
   * 自建这一侧用同一种答案，读取那条路就不必分叉。
   */
  readonly avatar?: string | undefined;
  /**
   * 擅长领域。**自由标签，没有写死的候选表**——一张写死的表在第 15 个领域出现时
   * 不会报错，只会让用户把它归进一个不对的档。
   */
  readonly tags?: readonly string[] | undefined;
  /** 「试试这样问我」。与 `TeamConfig.quickPrompts` 同一格数据、同一条纪律。 */
  readonly quickPrompts?: readonly string[] | undefined;
  /**
   * 覆盖运行时的默认模型。**留空即不写这个键**——下游据"有没有这个键"决定要不要给
   * 命令行传参（`agent-delegate.ts`），而一个空串会被传成 `--model ""`，当场报错。
   *
   * **只对外部运行方式成立**：内置运行时与主对话共用同一份模型配置，
   * 在这里写一个模型名没有任何消费者。
   */
  readonly model?: string | undefined;
  /** 覆盖运行时的思考等级。取值与限制见 {@link effortsFor}；留空即不写这个键。 */
  readonly effort?: AgentEffort | undefined;
  /**
   * **这个 Agent 在哪个目录里干活。** 留空即工作区根目录。
   *
   * ## 为什么必须有这一格
   *
   * 实测：团长把"读某个代码仓里的一手文件"派给本机 Claude Code 成员，成员一件都没做成
   * ——那个目录在工作区根之外，而那台机器上**没有可用的审批入口**（团长自己去读同一个
   * 目录，两次审批在时限内无人应答、按拒绝处理）。工作区根是资料目录，编码任务在代码仓里，
   * 而档案上此前没有任何一格说得出"在哪儿干活"。
   *
   * ## 它为什么修得动
   *
   * **本机命令行成员不跑在 Topos 沙箱里**：`agent-delegate.ts` 把原样 argv 交给子进程端口，
   * 中间没有 `confine`。于是交给它的 `cwd` 就是它的全部边界——被拒的那两次是命令行**自己**
   * 的权限模型在拦"cwd 之外"。这一格因此是启动参数，不是弹窗：无人值守也照样生效。
   *
   * ## 只对外部命令行成立
   *
   * 内置运行时走 Topos 自己的沙箱，而沙箱今天只有工作区根一个可读根。收下这一格等于让
   * 配置说一件不会发生的事。
   *
   * **必须是绝对路径**：相对路径的基准是"子进程起在哪儿"，而那正是这一格要定的事；
   * 收下相对路径的后果是同一份档案在两台机器上指向两个地方。
   * 目录**存不存在由组合根在保存时查**（这里是纯函数，碰不到文件系统）。
   */
  readonly workdir?: string | undefined;
  /**
   * **除工作目录与工作区根之外，这一位还够得着哪些目录。**
   *
   * 一份清单而不是一个目录，是实测逼出来的：一次任务同时要读代码仓与一个放在别处的
   * pptx，成员两个都够不着，四个工作项全部卡在第 1 步。两家命令行都支持可重复的
   * `--add-dir`（`agent-delegate.ts` 逐个交出去）。
   *
   * 与 {@link workdir} 同样的三条：必须绝对路径、只对外部命令行成立、
   * 存不存在由组合根在保存时查。一个都没有时**不写这个键**。
   */
  readonly extraDirs?: readonly string[] | undefined;
  /**
   * **这一位在本机能做到什么份上。** 不写即缺省档（跟着 `writable` 走：可写的按工作区
   * 写入，只读的按只读），行为与从前一字不差。
   *
   * ## 为什么需要 `unrestricted`
   *
   * 前面几格解决的都是**文件够不够得着**（工作目录、额外可访问目录）。命令类调用是另一件
   * 事：本机命令行自己的权限模型会拦下它们，而我们传的是"不弹窗"——于是**一次拦下就是
   * 一次拒绝**。实测的形态是成员起不了容器、跑不了包管理器、开不了端口。
   *
   * ## 它有多宽，如实说
   *
   * 这一档把这位成员在本机的边界**整个交出去**：它跑在用户自己的账号下，能做的事与用户
   * 在终端里能做的事一样多。**因此它只能由用户在 Agent 配置里显式选**，缺省一格不动；
   * 界面上要写清它意味着什么，不摆一个只写着档位名的下拉。
   *
   * 与前几格同一条：只对外部命令行成立。内置运行时跑在 Topos 自己的沙箱里，边界由沙箱
   * 模式与审批规则决定，档案上这一格没有任何消费者。
   */
  readonly access?: AgentAccess | undefined;
  readonly runtime: AgentRuntime;
}

/**
 * 本机执行档位的闭集。
 *
 * - `workspace`：缺省。可写成员按工作区写入，只读成员按只读——与从前逐字相同。
 * - `unrestricted`：不再逐条拦命令。整段代价写在 {@link AgentProfile.access} 上。
 *
 * 是闭集不是自由文本：收下一个认不出的值，得到的是一个保存得进去、派活时无人认识的
 * 档位，而用户以为自己设好了。
 */
export const AGENT_ACCESS_LEVELS = ['workspace', 'unrestricted'] as const;
export type AgentAccess = (typeof AGENT_ACCESS_LEVELS)[number];

/**
 * 闭集字段的解析。**认不出就抛**，不静默丢掉：丢掉的后果是一个保存得进去、
 * 派活时无人认识的设置，而用户以为自己设好了。
 */
function closedValue<T extends string>(
  raw: Record<string, unknown>,
  key: string,
  values: readonly T[],
  label: string,
): T | undefined {
  const declared = raw[key];
  if (declared === undefined) {
    return undefined;
  }
  if (!(values as readonly unknown[]).includes(declared)) {
    throw new Error(`不支持的${label}：${String(declared)}`);
  }
  return declared as T;
}

/** 目录一律绝对路径。相对路径在两台机器上指向两个地方。 */
function assertAbsolute(dirs: readonly string[]): void {
  for (const dir of dirs) {
    if (!isAbsolutePath(dir)) {
      throw new Error(`目录必须是绝对路径：${dir}。请填写完整路径，例如 /Users/me/code/project。`);
    }
  }
}

/**
 * 覆盖项的解析。**它们与运行方式一起判**，不是各判各的：
 * 内置运行时上写这些是无人消费的字段，收下它等于让配置说一件不会发生的事。
 */
/**
 * 头像那条相对路径。**只许是 `avatars/` 底下的一个文件名**。
 *
 * 它会被拼进工作区目录去读字节，所以这一格不是"任人写的字符串"：`..` 一旦放行，
 * 一份用户自己也写得进去的档案就成了读任意文件的入口。判据借 `isSafePathSegment`
 * ——边界判定的唯一真相在 core 那一侧，这里不另写一套。
 */
function avatarOf(raw: Record<string, unknown>): string | undefined {
  const value = optionalText(raw, 'avatar');
  if (value === undefined) {
    return undefined;
  }
  const prefix = 'avatars/';
  const segment = value.startsWith(prefix) ? value.slice(prefix.length) : undefined;
  if (segment === undefined || !isSafePathSegment(segment)) {
    throw new Error('头像必须是 avatars/ 下的一个文件名');
  }
  return value;
}

/**
 * 身份那三格（`topos-agent-identity` D1）。**留空即不写这个键**，空表也一样：
 * 交一份空表上去，盘上就多出几行空的，而"没写过"与"写了但清空了"在读的那一侧
 * 本来就不该是两件事。
 */
function identityOf(raw: Record<string, unknown>): {
  avatar?: string;
  tags?: readonly string[];
  quickPrompts?: readonly string[];
} {
  const avatar = avatarOf(raw);
  const tags = raw.tags === undefined ? [] : stringList(raw, 'tags');
  const quickPrompts = raw.quickPrompts === undefined ? [] : stringList(raw, 'quickPrompts');
  return {
    ...(avatar === undefined ? {} : { avatar }),
    ...(tags.length === 0 ? {} : { tags }),
    ...(quickPrompts.length === 0 ? {} : { quickPrompts }),
  };
}

function overridesOf(
  raw: Record<string, unknown>,
  runtime: AgentRuntime,
): {
  model?: string;
  effort?: AgentEffort;
  workdir?: string;
  extraDirs?: readonly string[];
  access?: AgentAccess;
} {
  const access = closedValue(raw, 'access', AGENT_ACCESS_LEVELS, '本机执行档位');
  const workdir = optionalText(raw, 'workdir');
  const extraDirs = raw.extraDirs === undefined ? [] : stringList(raw, 'extraDirs');
  assertAbsolute([...(workdir === undefined ? [] : [workdir]), ...extraDirs]);
  const model = optionalText(raw, 'model');
  const effort = closedValue(raw, 'effort', AGENT_EFFORTS, '思考等级');
  if (
    runtime.kind !== 'local-cli' &&
    (model !== undefined ||
      effort !== undefined ||
      workdir !== undefined ||
      access !== undefined ||
      extraDirs.length > 0)
  ) {
    throw new Error(
      '内置运行时与远程服务不接受模型、思考等级、工作目录或本机执行档位：' +
        '它们在工作区根内、按各自的配置执行。',
    );
  }
  if (effort !== undefined && !effortsFor(runtime).includes(effort)) {
    throw new Error(`该运行方式不支持的思考等级：${effort}`);
  }
  return {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(workdir === undefined ? {} : { workdir }),
    ...(extraDirs.length === 0 ? {} : { extraDirs }),
    ...(access === undefined ? {} : { access }),
  };
}

/**
 * 存量档案没有 `writable` 这一位时的**一次性推导**。
 *
 * `apply_patch` 也算：那是 Codex 的写入工具名，早期的档案里有（它同时是让分发
 * 起不来的那个名字）。推导只在读档时发生一次，随后按 {@link serializeAgentProfile}
 * 落回盘上——之后那一位是自己的事实，不再被工具表左右。
 */
const WRITE_TOOL_NAMES: readonly string[] = ['Write', 'Edit', 'apply_patch'];

function writableOf(raw: Record<string, unknown>, tools: readonly string[]): boolean {
  const declared = raw.writable;
  if (typeof declared === 'boolean') {
    return declared;
  }
  if (declared !== undefined) {
    throw new Error('writable 必须是布尔值');
  }
  return tools.some((tool) => WRITE_TOOL_NAMES.includes(tool));
}

/** 绝对路径：POSIX 的 `/` 开头，或 Windows 的盘符开头。相对路径在两台机器上指向两个地方。 */
function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(value);
}

function recordOf(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

function requiredText(raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${key} 缺失或为空`);
  }
  return value.trim();
}

function optionalText(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${key} 必须是非空字符串`);
  }
  return value.trim();
}

function stringList(raw: Record<string, unknown>, key: string): readonly string[] {
  const value = raw[key];
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string' && entry !== '')) {
    throw new Error(`${key} 必须是字符串数组`);
  }
  return [...new Set(value)];
}

function runtimeOf(value: unknown): AgentRuntime {
  const raw = recordOf(value, 'runtime');
  const kind = requiredText(raw, 'kind');
  if (kind === 'topos') {
    return { kind };
  }
  if (kind === 'local-cli') {
    const provider = requiredText(raw, 'provider');
    if (!(LOCAL_AGENT_PROVIDERS as readonly string[]).includes(provider)) {
      throw new Error(`不支持的本机 Agent：${provider}`);
    }
    const version = optionalText(raw, 'version');
    return {
      kind,
      provider: provider as LocalAgentProvider,
      command: requiredText(raw, 'command'),
      ...(version === undefined ? {} : { version }),
    };
  }
  if (kind === 'a2a') {
    if ('token' in raw || 'apiKey' in raw || 'secret' in raw) {
      throw new Error('远程 Agent 的凭据必须使用环境变量引用，不能写入档案');
    }
    const agentCardUrl = requiredText(raw, 'agentCardUrl');
    let parsed: URL;
    try {
      parsed = new URL(agentCardUrl);
    } catch {
      throw new Error('agentCardUrl 必须是有效 URL');
    }
    if (
      parsed.protocol !== 'https:' &&
      !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(agentCardUrl)
    ) {
      throw new Error('远程 Agent 必须使用 HTTPS；仅本机地址允许 HTTP');
    }
    const bearerTokenEnv = optionalText(raw, 'bearerTokenEnv');
    return { kind, agentCardUrl, ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }) };
  }
  throw new Error(`不支持的 Agent 运行方式：${kind}`);
}

export function parseAgentProfile(text: string, expectedId: string): AgentProfile {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error('Agent 档案不是有效 JSON', { cause: error });
  }
  const raw = recordOf(value, 'Agent 档案');
  const id = requiredText(raw, 'id');
  if (!isSafePathSegment(id) || id !== expectedId) {
    throw new Error(`Agent 标识必须与文件名一致且不含路径分隔符：${expectedId}`);
  }
  const expert = requiredText(raw, 'expert');
  if (!isSafePathSegment(expert)) {
    throw new Error('expert 必须是不含路径分隔符的名称');
  }
  const tools = stringList(raw, 'tools');
  const runtime = runtimeOf(raw.runtime);
  return {
    id,
    displayName: requiredText(raw, 'displayName'),
    description: requiredText(raw, 'description'),
    instructions: requiredText(raw, 'instructions'),
    expert,
    tools,
    writable: writableOf(raw, tools),
    ...identityOf(raw),
    ...overridesOf(raw, runtime),
    runtime,
  };
}

export function serializeAgentProfile(profile: AgentProfile): string {
  return `${JSON.stringify(profile, null, 2)}\n`;
}
