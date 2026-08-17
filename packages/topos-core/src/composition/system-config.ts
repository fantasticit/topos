/**
 * **一份系统配置：`<home>/config.json`**（默认即 `~/.topos/config.json`）。
 *
 * 从前是三份，各在各的地方、结构还都不一样：命令行的端点在 `cli/config.json`，
 * 桌面端的模型档案在 `users/<uid>/models.json`，桌面端选中的工作区在
 * `desktop/config.json`。同一台机器上要配两遍，而"我在桌面端配好的模型"在命令行里
 * 根本不存在。
 *
 * ## 里面放什么
 *
 * **模型数组 + 工作空间登记**——两样都是"这台机器上有什么"这类事实。
 *
 * 技能与专家**不在**里面：它们的正文是 markdown 与 JSON 文件，靠目录扫描发现
 * （`<home>/skills/`、`<home>/experts/`）。往配置里再抄一份清单，等于多一处会过期的
 * 真相——装了一个技能忘了登记，它就在清单上消失，而目录里明明躺着。
 *
 * ## 工作空间登记为什么必须有
 *
 * 工作空间现在可以是用户自己挑的任意文件夹。那个路径不写下来就没人知道：目录扫描
 * 找得到缺省落点底下的，找不到用户指到别处的那些。
 *
 * ## 密钥
 *
 * 和档案一起放在这份文档里（`DocStore` 建文件即 0600，不留 chmod 窗口）。分成两个
 * 文件的唯一好处是"配置可以随便看"，而那个好处换来的是两份文件必须同步——
 * 少同步一次，界面上就会出现一个有档案没密钥的模型。
 */
import { SYSTEM_CONFIG_KEY } from '../protocol/paths.js';
import type { DocStore } from '../store/types.js';

import { EMPTY_MODEL_DOC, type ModelProfileDoc } from './model-profiles.js';

/**
 * 系统配置的文档键。**定义在协议层**（`protocol/paths.ts`）：界面也要拿它告诉用户
 * "你的配置在哪"，而界面只引得到 `@topos/core/protocol`。两处各写一份字面量的下场是
 * 改了键名运行时读新的、界面显示旧的，用户照着界面去找会扑空。
 */
export { SYSTEM_CONFIG_KEY } from '../protocol/paths.js';

export const SYSTEM_CONFIG_VERSION = 1;

export interface WorkspaceEntry {
  readonly id: string;
  /** 给人看的名字。可以和目录名不同——用户改个显示名不该动到磁盘。 */
  readonly name: string;
  /**
   * 这个工作空间的**沙箱根**，即 agent 可写的那片目录。
   *
   * 缺省（不给）表示用内置落点 `<home>/users/<uid>/workspaces/<id>/files`。
   * 会话日志与产物索引**永远不在这里**，它们留在 AGENT_HOME 下——审计链的根
   * 不该由用户挑的文件夹决定（见 `scope/workspace.ts` 的边界校验）。
   */
  readonly root?: string | undefined;
  /** 属于哪个用户。缺省即默认用户；保留这一层是为了不改动四层作用域的第一层。 */
  readonly owner?: string | undefined;
}

export interface SystemConfig {
  readonly version: number;
  readonly models: ModelProfileDoc;
  readonly workspaces: readonly WorkspaceEntry[];
}

export const EMPTY_SYSTEM_CONFIG: SystemConfig = Object.freeze({
  version: SYSTEM_CONFIG_VERSION,
  models: EMPTY_MODEL_DOC,
  workspaces: Object.freeze([]),
});

/**
 * 读一份系统配置。
 *
 * **读不出来退回空的，不抛**：与专家 / 团队配置刻意相反（那两者解析失败必须抛，
 * 因为兜底会让一个只读子代理带着写入工具跑起来）。这里退回空的代价只是"还没配过"，
 * 宿主会照常提示去配；而抛的代价是**整个客户端起不来**，用户连改配置的界面都进不去。
 */
export async function readSystemConfig(docs: DocStore): Promise<SystemConfig> {
  const raw = await docs.read(SYSTEM_CONFIG_KEY);
  if (raw === null) {
    return EMPTY_SYSTEM_CONFIG;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SystemConfig>;
    return {
      version: typeof parsed.version === 'number' ? parsed.version : SYSTEM_CONFIG_VERSION,
      models: modelsOf(parsed.models),
      workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
    };
  } catch {
    return EMPTY_SYSTEM_CONFIG;
  }
}

function modelsOf(raw: Partial<ModelProfileDoc> | undefined): ModelProfileDoc {
  if (raw === undefined || raw === null) {
    return EMPTY_MODEL_DOC;
  }
  return {
    currentId: typeof raw.currentId === 'string' ? raw.currentId : null,
    profiles: Array.isArray(raw.profiles) ? raw.profiles : [],
    secrets: typeof raw.secrets === 'object' && raw.secrets !== null ? raw.secrets : {},
  };
}

export async function writeSystemConfig(docs: DocStore, config: SystemConfig): Promise<void> {
  await docs.write(SYSTEM_CONFIG_KEY, JSON.stringify(config, null, 2));
}

/** 登记（或改写）一个工作空间。**同 id 是替换**：一次改路径不该留下两条矛盾的登记。 */
export function registerWorkspaceEntry(config: SystemConfig, entry: WorkspaceEntry): SystemConfig {
  return {
    ...config,
    workspaces: [...config.workspaces.filter((one) => one.id !== entry.id), entry],
  };
}

/** 注销一个工作空间。本来就没有时静静返回原样——幂等。 */
export function removeWorkspaceEntry(config: SystemConfig, workspaceId: string): SystemConfig {
  return {
    ...config,
    workspaces: config.workspaces.filter((one) => one.id !== workspaceId),
  };
}

/** 按 id 找登记项；没有就是 `undefined`（那表示它用缺省落点，或者根本没登记过）。 */
export function workspaceEntryOf(
  config: SystemConfig,
  workspaceId: string,
): WorkspaceEntry | undefined {
  return config.workspaces.find((one) => one.id === workspaceId);
}
