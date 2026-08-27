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
import { SYSTEM_CONFIG_DAMAGED_KEY, SYSTEM_CONFIG_KEY } from '../protocol/paths.js';
import type { DocStore } from '../store/types.js';

import { EMPTY_MODEL_DOC, type ModelProfile, type ModelProfileDoc } from './model-profiles.js';

/**
 * 系统配置的文档键。**定义在协议层**（`protocol/paths.ts`）：界面也要拿它告诉用户
 * "你的配置在哪"，而界面只引得到 `@topos/core/protocol`。两处各写一份字面量的下场是
 * 改了键名运行时读新的、界面显示旧的，用户照着界面去找会扑空。
 */
export { SYSTEM_CONFIG_DAMAGED_KEY, SYSTEM_CONFIG_KEY } from '../protocol/paths.js';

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
  /**
   * 一方插件各自拥有的用户级配置口袋。core 只校验它是对象并原样保留，
   * 不读取其中任何命名空间的结构。
   */
  readonly extensions?: Readonly<Record<string, unknown>>;
}

export const EMPTY_SYSTEM_CONFIG: SystemConfig = Object.freeze({
  version: SYSTEM_CONFIG_VERSION,
  models: EMPTY_MODEL_DOC,
  workspaces: Object.freeze([]),
  extensions: Object.freeze({}),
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
      workspaces: entriesOf(parsed.workspaces),
      ...(parsed.extensions === undefined ? {} : { extensions: extensionsOf(parsed.extensions) }),
    };
  } catch {
    await quarantine(docs, raw);
    return EMPTY_SYSTEM_CONFIG;
  }
}

/**
 * 把读不出来的那份字节**原样存档**，再退回空表。
 *
 * 退回空表本身是对的（见上），但它下游是读改写：`openWorkspaceContext` 每次新建
 * 工作区都读一遍、加一条、写回去。少了这一步，用户手改配置多打一个逗号之后，
 * 下一次启动就把模型档案、明文密钥、既有工作空间登记全部覆盖掉，而"我明明配过
 * 密钥"这句话再也找不到对证。
 *
 * 存档失败不许连累启动：那只是少一份备份，而抛出去就是客户端起不来。
 */
async function quarantine(docs: DocStore, raw: string): Promise<void> {
  try {
    /*
     * **不覆盖已有的存档。**
     *
     * 键是固定的一个。第一次损坏存下的是**带密钥**那份，随后客户端按空表跑起来、
     * 一次读改写把 `config.json` 换成没有密钥的新配置；一周后用户再改坏一次，
     * 无条件覆盖就把那份原始密钥永久抹掉了——正是这一层要防的事，只是晚了一步。
     */
    if (await docs.exists(SYSTEM_CONFIG_DAMAGED_KEY)) {
      return;
    }
    await docs.write(SYSTEM_CONFIG_DAMAGED_KEY, raw);
    process.stderr.write(
      `[topos] ${SYSTEM_CONFIG_KEY} 解析不了，已存档到 ${SYSTEM_CONFIG_DAMAGED_KEY}，` +
        '本次按"还没配过"启动。\n',
    );
  } catch {
    // 存不下就算了，见上。
  }
}

/**
 * **旧的两格具名指针 → 通用绑定表的键。**
 *
 * 这是一张**单向的、要删掉的迁移表**，不是接线。它存在的唯一理由是：`config.json` 里
 * 从前有 `visionId` / `imageGenId` 两个字段，而升级上来的机器一次重配都不该做。
 *
 * **代价如实说**：core 因此认识两个插件的键串。它有一道守卫——宿主侧一条用例断言这两个
 * 值与两个插件包导出的模型槽键**逐字相同**（漂了的话迁移会写进一个没人读的键，
 * 现象正是「旧配置静默失效」）。删除条件是一个大版本之后。
 */
export const LEGACY_MODEL_BINDINGS = Object.freeze({
  visionId: 'topos.image-understanding',
  imageGenId: 'topos.image-generation',
});

/** `config.json` 里那份模型段可能带的旧字段。**只有下面那个归一函数认识它们。** */
interface LegacyModelFields {
  readonly visionId?: unknown;
  readonly imageGenId?: unknown;
}

/**
 * 把旧的两格折进绑定表。
 *
 * **新表优先**：用户在新界面上改过之后，旧字段仍然躺在文件里（要等下一次写入才被抹掉）。
 * 旧的覆盖新的话，现象是用户每改一次、重启一次就被改回去一次——比静默失效更难查，
 * 因为它看起来像"没保存成功"。
 */
function foldLegacyBindings(
  bindings: Record<string, string>,
  raw: LegacyModelFields,
): Record<string, string> {
  const folded = { ...bindings };
  for (const [field, key] of Object.entries(LEGACY_MODEL_BINDINGS)) {
    const id = (raw as Record<string, unknown>)[field];
    if (typeof id === 'string' && id !== '' && folded[key] === undefined) {
      folded[key] = id;
    }
  }
  return folded;
}

function bindingsOf(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function modelsOf(
  raw: (Partial<ModelProfileDoc> & LegacyModelFields) | undefined,
): ModelProfileDoc {
  if (raw === undefined || raw === null) {
    return EMPTY_MODEL_DOC;
  }
  return {
    currentId: typeof raw.currentId === 'string' ? raw.currentId : null,
    /*
     * **这里是显式重建对象**：加一个字段而不在这里列一行，它就在读盘那一步被悄悄丢掉——
     * 用户配好的东西重启之后没了，而界面上看不出任何区别。
     *
     * 绑定表这一行同时是**旧配置的归一点**，而这里是全仓唯一一处把 JSON 变成
     * `ModelProfileDoc` 的地方：放在这里，每一个消费者都不必知道曾经有过旧字段。
     */
    bindings: foldLegacyBindings(bindingsOf(raw.bindings), raw),
    profiles: Array.isArray(raw.profiles) ? raw.profiles.filter(isRecordWithId<ModelProfile>) : [],
    secrets: typeof raw.secrets === 'object' && raw.secrets !== null ? raw.secrets : {},
  };
}

/**
 * 数组里的元素**逐个校验**。
 *
 * `JSON.parse(raw) as Partial<SystemConfig>` 那个断言把"元素可以是任意 JSON 值"
 * 从类型系统里抹掉了：`[null, {...}]` 会让下游读 `null.id` 当场抛，而那个抛发生在
 * 启动路径上——一个手改坏的数组元素等于整个客户端起不来。挑掉不合规的那几条，
 * 剩下的照常认。
 */
function entriesOf(raw: unknown): readonly WorkspaceEntry[] {
  return Array.isArray(raw) ? raw.filter(isRecordWithId<WorkspaceEntry>) : [];
}

function extensionsOf(raw: unknown): Readonly<Record<string, unknown>> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function isRecordWithId<T>(value: unknown): value is T {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string'
  );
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
