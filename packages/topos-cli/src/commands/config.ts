/**
 * 命令行自己的环境契约。
 *
 * **`@topos/core` 刻意不读任何环境变量**（它不认识端点，也不替部署方猜），
 * 于是"从哪儿读配置"这件事只能由宿主定。命令行是宿主，契约就写在这里，
 * 而且只写在这里——散在各命令里读 `process.env`，等于每加一个命令就多一份
 * 悄悄不一致的默认值。
 *
 * 两处缺省值是**安全决定**，不是便利：
 *
 *  - `TOPOS_SANDBOX_MODE` 缺省 `danger-full-access`：保持产品既有的完全访问体验；
 *    审批层独立负责标准模式下的 Shell 精确命令首次询问与敏感操作拦截。
 *  - `TOPOS_SANDBOX_ENFORCEMENT` 缺省 `partial`：缺省成 `full` 会让 Windows 上
 *    任何命令都跑不了。这是一个**明写出来的降级**——`topos doctor` 会把本机实际
 *    拿到的完整性报出来，用户据此决定要不要调紧。
 */
import {
  CACHE_USAGE_FIELDS,
  MODEL_USAGE_FIELDS,
  SANDBOX_ENFORCEMENTS,
  SANDBOX_MODES,
} from '@topos/core';
import type { SandboxEnforcement, SandboxMode, UsageField } from '@topos/core';

import { USAGE_SCOPES } from '../render/usage.js';
import type { UsageScope } from '../render/usage.js';

export type EnvTable = Readonly<Record<string, string | undefined>>;

export const ENV_KEYS = {
  home: 'TOPOS_HOME',
  user: 'TOPOS_USER',
  workspace: 'TOPOS_WORKSPACE',
  baseUrl: 'TOPOS_MODEL_BASE_URL',
  apiKey: 'TOPOS_MODEL_API_KEY',
  model: 'TOPOS_MODEL',
  sandboxMode: 'TOPOS_SANDBOX_MODE',
  enforcement: 'TOPOS_SANDBOX_ENFORCEMENT',
  fillUsage: 'TOPOS_MODEL_FILL_USAGE',
  contextWindow: 'TOPOS_MODEL_CONTEXT_WINDOW',
  usageScope: 'TOPOS_MODEL_USAGE_SCOPE',
  /*
   * 以下五个是**布尔开关**（走 `capabilityEnabled`：`0`/`false`/`off`/空串算关，其余算开）。
   */
  work: 'TOPOS_WORK',
  subagent: 'TOPOS_SUBAGENT',
  workflow: 'TOPOS_WORKFLOW',
  skillInstall: 'TOPOS_SKILL_INSTALL',
  mcp: 'TOPOS_MCP',
  externalAgent: 'TOPOS_EXTERNAL_AGENT',
  /**
   * **`TOPOS_TEAM` 不是开关，是团队名**——`runtime.ts` 拿它当会话没选过团队时的初始值。
   *
   * 特意挪出上面那一组并单独说明：桌面宿主那张表里曾经并排放着一条 `team`，读表的人
   * 照着写 `TOPOS_TEAM=0`，得到的是「去找一个名叫 `0` 的团队」然后 `TEAM_NOT_FOUND`
   * （那条已经摘掉，`host-capabilities.ts` 留着墓碑）。同一张平表里混着两种语义而没有
   * 任何标记，是那次误用的全部成因。**要关掉团队，办法是不设它，不是设成 `0`。**
   */
  team: 'TOPOS_TEAM',
  /**
   * agent 跑命令用哪个壳（**绝对路径**；调用形态跟着方言走）。
   *
   * 登记在这里是因为它**要告诉用户**：Windows 上缺省解析到**系统自带的
   * PowerShell**（`System32\\WindowsPowerShell\\v1.0`，随系统出厂，不捆绑任何东西），
   * 因此那台机器上的命令工具叫 `PowerShell` 而不是 `Bash`。要用别的壳就拿这个变量
   * 指过去，**方言跟着解析出来的可执行文件走**。
   *
   * 不去 `PATH` 里搜任意壳——理由与沙箱启动器相同：能改 `PATH` 的人就能掉包
   * 「模型的每一条命令由谁来解释」。
   */
  shell: 'TOPOS_SHELL',
} as const;

/**
 * 可选能力的开关：**缺省全开**，显式关掉才关。
 *
 * 与端点那几项相反的取舍，理由也相反：端点没配就是这台机器跑不了模型，猜一个
 * 只会让人以为配好了；而工作项 / 子代理 / 流程装不装只改变模型的做事方式，
 * 不装的后果**没有任何现象**——工具表里少几条、提示词里少几节，模型不会报错，
 * 它只会告诉用户"我做不到"。实测撞到的就是这个形态，所以命令行替用户拨开它们。
 *
 * `@topos/core` 那边不给默认值仍然是对的：库不替部署方决定。命令行**就是**那个
 * 部署方，这里是它发声的位置。
 */
export function capabilityEnabled(env: EnvTable, key: string): boolean {
  const raw = env[key];
  if (raw === undefined) {
    return true;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized !== '0' && normalized !== 'false' && normalized !== 'off' && normalized !== '';
}

/**
 * 输入用量的口径（design D5）。
 *
 * **这是一个已经踩过的坑，不是假想**：某些端点报的输入用量**已扣除**缓存命中部分，
 * 另一些**包含**它。拿它当"这次读了多少上下文"，在前一种口径下会低估一个数量级——
 * 于是状态栏说还剩大半，实际早已贴着窗口上限。
 *
 * 因此口径是**显式声明**，不做嗅探、也不给默认值：不声明时状态栏干脆不给合计
 * （见 `render/usage.ts`），只把两项原样列出来。少一个数字，好过多一个错的。
 *
 * 词汇表本身在 `render/usage.ts`——**环境变量的取值就是那套词**，两处各写一份
 * 迟早对不上，而对不上的那一天，一个拼写正确的口径会被当成没配。
 */
export { USAGE_SCOPES };
export type { UsageScope };

/**
 * `TOPOS_MODEL_FILL_USAGE` 的简写：缓存两项。
 *
 * 有它是因为**实测撞上的就是这一档**：接一个真端点时，它不回传缓存写入量，
 * 于是第一次模型调用就以 `MODEL_USAGE_MISSING` 终止——一次连模型都答完了的运行，
 * 死在了记账上。`@topos/core` 拒绝静默补零是对的（三项对齐、一项归零的账单最难查），
 * 但**声明该由谁来发**这件事此前没有落点：命令行是宿主，落点就在这里。
 *
 * 简写不等于默认值：**缺省仍然是空表**。声明「这个端点不报缓存写入量」是一句
 * 关于具体端点的判断，命令行替用户发这句话，等于把「不支持缓存」和
 * 「这次没命中缓存」重新搅在一起——而那正是 core 那一层拒绝补零要防的事。
 */
export const FILL_USAGE_SHORTHAND = 'cache';

/** 可被声明补零的字段全集。原样取自 `@topos/core`，本包不另抄一份。 */
export const FILL_USAGE_FIELDS: readonly UsageField[] = MODEL_USAGE_FIELDS;

export const DEFAULT_USER_ID = 'local';
export const DEFAULT_WORKSPACE_ID = 'default';

export interface ModelEndpointConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  /** 缺省 Bearer；只有共用渠道明确声明无认证时才出现。 */
  readonly auth?: 'none' | undefined;
}

export interface ToposConfig {
  readonly home: string | undefined;
  readonly userId: string;
  readonly workspaceId: string;
  /** 未配置端点时缺省。**这不是缺省形态**，是"这台机器还跑不了模型"。 */
  readonly endpoint: ModelEndpointConfig | undefined;
  /** 端点配置不全时，缺了哪几项。供 `doctor` 与 `run` 给出可操作的提示。 */
  readonly missing: readonly string[];
  readonly sandboxMode: SandboxMode;
  readonly requiredEnforcement: SandboxEnforcement;
  /** 允许补零的用量字段。**缺省空表**：不声明就不补零。 */
  readonly fillUsage: readonly UsageField[];
  /** 认不出来的补零字段名。**绝不静默忽略**：用户以为自己声明了什么，而并没有。 */
  readonly unknownFillUsage: readonly string[];
  /** 模型上下文窗口大小。**未配置即缺省**，此时界面不显示任何百分比。 */
  readonly contextWindow: number | undefined;
  /** 输入用量口径。**未声明即缺省**，此时界面不给合计。 */
  readonly usageScope: UsageScope | undefined;
  /**
   * 认不出来的口径 / 窗口值，连同它的键名。
   *
   * **同样绝不静默忽略**：一个拼错的口径被当成"没配"，得到的是一份看起来正常、
   * 实则少算一个数量级的用量——而用户以为自己已经把口径说清楚了。
   */
  readonly invalidUsageSettings: readonly string[];
}

/** 窗口大小：正整数才算数。0 与负数不是"没配"，是配错了。 */
function parseContextWindow(raw: string | undefined): {
  value: number | undefined;
  invalid: boolean;
} {
  if (raw === undefined) {
    return { value: undefined, invalid: false };
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0
    ? { value: parsed, invalid: false }
    : { value: undefined, invalid: true };
}

/**
 * 环境表里那个上下文窗口，**认不出来就是没配**。
 *
 * 单独导出是为了让装配那一侧（`runtime.ts` 的 `pluginWiringOf`）与显示那一侧
 * （状态栏、`/context`）读的是**同一句解析**。各写一份的话，"什么算配了"这件事
 * 会有两个答案，而分岔之后的现象是：百分比显示得好好的，上下文管理却整块没装。
 */
export function contextWindowOf(env: EnvTable): number | undefined {
  return parseContextWindow(trimmed(env, ENV_KEYS.contextWindow)).value;
}

function parseFillUsage(raw: string | undefined): {
  fields: readonly UsageField[];
  unknown: readonly string[];
} {
  if (raw === undefined) {
    return { fields: [], unknown: [] };
  }
  const fields: UsageField[] = [];
  const unknown: string[] = [];
  for (const token of raw.split(',').map((each) => each.trim())) {
    if (token === '') {
      continue;
    }
    if (token === FILL_USAGE_SHORTHAND) {
      fields.push(...CACHE_USAGE_FIELDS);
    } else if ((MODEL_USAGE_FIELDS as readonly string[]).includes(token)) {
      fields.push(token as UsageField);
    } else {
      unknown.push(token);
    }
  }
  return { fields: [...new Set(fields)], unknown };
}

function trimmed(env: EnvTable, key: string): string | undefined {
  const value = env[key];
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return value !== undefined && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export function readConfig(env: EnvTable): ToposConfig {
  const fill = parseFillUsage(trimmed(env, ENV_KEYS.fillUsage));
  const window = parseContextWindow(trimmed(env, ENV_KEYS.contextWindow));
  const scopeRaw = trimmed(env, ENV_KEYS.usageScope);
  const scope = (USAGE_SCOPES as readonly string[]).includes(scopeRaw ?? '')
    ? (scopeRaw as UsageScope)
    : undefined;
  const baseUrl = trimmed(env, ENV_KEYS.baseUrl);
  const apiKey = trimmed(env, ENV_KEYS.apiKey);
  const model = trimmed(env, ENV_KEYS.model);
  // 凭据不算必填：本地端点不校验它，缺它按空串走（详见 `settings.ts` 的 `endpointOf`）。
  const missing = [
    ...(baseUrl === undefined ? [ENV_KEYS.baseUrl] : []),
    ...(model === undefined ? [ENV_KEYS.model] : []),
  ];

  return {
    home: trimmed(env, ENV_KEYS.home),
    userId: trimmed(env, ENV_KEYS.user) ?? DEFAULT_USER_ID,
    workspaceId: trimmed(env, ENV_KEYS.workspace) ?? DEFAULT_WORKSPACE_ID,
    endpoint:
      baseUrl !== undefined && model !== undefined
        ? { baseUrl, apiKey: apiKey ?? '', model }
        : undefined,
    missing,
    sandboxMode: oneOf(trimmed(env, ENV_KEYS.sandboxMode), SANDBOX_MODES, 'danger-full-access'),
    requiredEnforcement: oneOf(trimmed(env, ENV_KEYS.enforcement), SANDBOX_ENFORCEMENTS, 'partial'),
    fillUsage: fill.fields,
    unknownFillUsage: fill.unknown,
    contextWindow: window.value,
    usageScope: scope,
    invalidUsageSettings: [
      ...(window.invalid ? [ENV_KEYS.contextWindow] : []),
      ...(scopeRaw !== undefined && scope === undefined ? [ENV_KEYS.usageScope] : []),
    ],
  };
}
