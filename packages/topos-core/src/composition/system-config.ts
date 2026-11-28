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
 * 外部内容资产与专家**不在**里面：它们靠各自提供方发现
 * （插件私有资产、`<home>/experts/`）。往配置里再抄一份清单，等于多一处会过期的
 * 真相——额外维护登记表只会制造“盘上存在、清单消失”的分叉。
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

import {
  EMPTY_MODEL_DOC,
  type ModelChannel,
  type ModelDefaults,
  type ModelModality,
  type ModelProfile,
  type ModelProfileDoc,
  type ModelPurpose,
} from './model-profiles.js';

/**
 * 系统配置的文档键。**定义在协议层**（`protocol/paths.ts`）：界面也要拿它告诉用户
 * "你的配置在哪"，而界面只引得到 `@topos/core/protocol`。两处各写一份字面量的下场是
 * 改了键名运行时读新的、界面显示旧的，用户照着界面去找会扑空。
 */
export { SYSTEM_CONFIG_DAMAGED_KEY, SYSTEM_CONFIG_KEY } from '../protocol/paths.js';

export const SYSTEM_CONFIG_VERSION = 2;

export interface WorkspaceEntry {
  readonly id: string;
  /** 给人看的名字。可以和目录名不同——用户改个显示名不该动到磁盘。 */
  readonly name: string;
  /** 从工作区列表隐藏；目录、会话和产物仍原样保留。 */
  readonly hidden?: true | undefined;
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
 * **读不出来退回空的，不抛**：与专家 / 成员组配置刻意相反（那两者解析失败必须抛，
 * 因为兜底会让一个只读派生运行带着写入工具跑起来）。这里退回空的代价只是"还没配过"，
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
      version: readableVersionOf(parsed.version),
      models: modelsOf(parsed.models, parsed.version),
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

interface LegacyModelProfile {
  readonly id: string;
  readonly displayName?: unknown;
  readonly baseUrl?: unknown;
  readonly model?: unknown;
  readonly fillUsage?: unknown;
  readonly contextWindow?: unknown;
  readonly rpmLimit?: unknown;
  readonly usageScope?: unknown;
}

function modelsOf(raw: unknown, version: unknown): ModelProfileDoc {
  if (raw === undefined || raw === null) {
    return EMPTY_MODEL_DOC;
  }
  const record = raw as Partial<ModelProfileDoc>;
  if (
    typeof version === 'number' &&
    version >= SYSTEM_CONFIG_VERSION &&
    Array.isArray(record.channels)
  ) {
    return v2ModelsOf(record);
  }
  return migrateLegacyModels(record);
}

function readableVersionOf(version: unknown): number {
  return typeof version === 'number' && Number.isInteger(version) && version > SYSTEM_CONFIG_VERSION
    ? version
    : SYSTEM_CONFIG_VERSION;
}

function v2ModelsOf(raw: Partial<ModelProfileDoc>): ModelProfileDoc {
  return {
    currentId: typeof raw.currentId === 'string' ? raw.currentId : null,
    ...(typeof raw.previousApiId === 'string' ? { previousApiId: raw.previousApiId } : {}),
    /*
     * **这里是显式重建对象**：加一个字段而不在这里列一行，它就在读盘那一步被悄悄丢掉——
     * 用户配好的东西重启之后没了，而界面上看不出任何区别。
     *
     * 绑定表这一行同时是**旧配置的归一点**，而这里是全仓唯一一处把 JSON 变成
     * `ModelProfileDoc` 的地方：放在这里，每一个消费者都不必知道曾经有过旧字段。
     */
    ...(Array.isArray(raw.providerMigrations)
      ? {
          providerMigrations: raw.providerMigrations.filter(
            (one): one is string => typeof one === 'string',
          ),
        }
      : {}),
    bindings: bindingsOf(raw.bindings),
    channels: Array.isArray(raw.channels) ? raw.channels.filter(isRecordWithId<ModelChannel>) : [],
    profiles: Array.isArray(raw.profiles)
      ? raw.profiles.filter(isRecordWithId<ModelProfile>).map(normalizedV2Profile)
      : [],
    channelSecrets:
      typeof raw.channelSecrets === 'object' && raw.channelSecrets !== null
        ? (raw.channelSecrets as Record<string, string>)
        : {},
    ...(typeof raw.catalogAutoUpdate === 'boolean'
      ? { catalogAutoUpdate: raw.catalogAutoUpdate }
      : {}),
  };
}

function normalizedV2Profile(profile: ModelProfile): ModelProfile {
  const purpose =
    typeof profile.purpose === 'string' && profile.purpose.trim() !== ''
      ? profile.purpose
      : 'unclassified';
  const defaults = profile.defaults as unknown;
  return {
    ...profile,
    purpose,
    defaults:
      typeof defaults === 'object' &&
      defaults !== null &&
      (defaults as { purpose?: unknown }).purpose === purpose
        ? (defaults as ModelDefaults)
        : ({ purpose } as ModelDefaults),
  };
}

function legacyProfilesOf(raw: Partial<ModelProfileDoc>): readonly LegacyModelProfile[] {
  return Array.isArray(raw.profiles) ? raw.profiles.filter(isRecordWithId<LegacyModelProfile>) : [];
}

function legacySecretsOf(raw: unknown): Readonly<Record<string, string>> {
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function normalizedBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  try {
    const url = new URL(raw);
    const pathname = url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host}${pathname}${url.search}`;
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

function legacyChannelAuth(secret: string): 'bearer' | 'none' {
  /*
   * v1 没有认证方式字段；它的真实发送语义只有一条：密钥为空就不带认证头。
   * 不能从主机名猜认证方式，否则 Docker 服务名、局域网 DNS 或无认证代理都会在升级后失效。
   */
  return secret.trim() === '' ? 'none' : 'bearer';
}

function channelNameOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname || '自定义渠道';
  } catch {
    return '自定义渠道';
  }
}

function uniqueChannelName(base: string, counts: Map<string, number>): string {
  const count = (counts.get(base) ?? 0) + 1;
  counts.set(base, count);
  return count === 1 ? base : `${base} (${String(count)})`;
}

interface LegacyPurpose {
  readonly purpose: ModelPurpose;
  readonly inputModalities: readonly ModelModality[];
  readonly outputModalities: readonly ModelModality[];
  readonly defaults: ModelDefaults;
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

interface LegacyProfileClaim {
  readonly purpose: ModelPurpose;
  readonly inputModalities: readonly ModelModality[];
  readonly outputModalities: readonly ModelModality[];
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

interface LegacyModelsWithClaims extends Partial<ModelProfileDoc> {
  readonly migrationClaims?: unknown;
}

function legacyClaimsOf(
  raw: LegacyModelsWithClaims,
  profileId: string,
): readonly LegacyProfileClaim[] {
  if (typeof raw.migrationClaims !== 'object' || raw.migrationClaims === null) {
    return [];
  }
  const byProfile = (raw.migrationClaims as Record<string, unknown>)[profileId];
  if (typeof byProfile !== 'object' || byProfile === null) {
    return [];
  }
  return Object.values(byProfile as Record<string, unknown>).flatMap((value) => {
    if (typeof value !== 'object' || value === null) {
      return [];
    }
    const claim = value as Record<string, unknown>;
    if (typeof claim.purpose !== 'string' || claim.purpose.trim() === '') {
      return [];
    }
    const modalities = (candidate: unknown): readonly ModelModality[] =>
      Array.isArray(candidate)
        ? candidate.filter((one): one is ModelModality =>
            ['text', 'image', 'audio', 'video'].includes(String(one)),
          )
        : [];
    return [
      {
        purpose: claim.purpose,
        inputModalities: modalities(claim.inputModalities),
        outputModalities: modalities(claim.outputModalities),
        ...(typeof claim.extensions === 'object' && claim.extensions !== null
          ? { extensions: claim.extensions as Readonly<Record<string, unknown>> }
          : {}),
      },
    ];
  });
}

function legacyPurposeOf(
  profile: LegacyModelProfile,
  currentId: string | null,
  claims: readonly LegacyProfileClaim[],
): LegacyPurpose {
  const allClaims =
    profile.id === currentId
      ? [
          {
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
          } satisfies LegacyProfileClaim,
          ...claims,
        ]
      : claims;
  const purposes = new Set(allClaims.map((claim) => claim.purpose));
  const extensions = Object.assign({}, ...allClaims.map((claim) => claim.extensions ?? {}));
  if (purposes.size !== 1) {
    return {
      purpose: 'unclassified',
      inputModalities: ['text'],
      outputModalities: ['text'],
      defaults: { purpose: 'unclassified' },
      ...(Object.keys(extensions).length === 0 ? {} : { extensions }),
    };
  }
  const purpose = [...purposes][0] ?? 'unclassified';
  const inputModalities = [...new Set(allClaims.flatMap((claim) => claim.inputModalities))];
  const outputModalities = [...new Set(allClaims.flatMap((claim) => claim.outputModalities))];
  return {
    purpose,
    inputModalities: inputModalities.length === 0 ? ['text'] : inputModalities,
    outputModalities: outputModalities.length === 0 ? ['text'] : outputModalities,
    defaults: { purpose },
    ...(Object.keys(extensions).length === 0 ? {} : { extensions }),
  };
}

function profileFromLegacy(
  profile: LegacyModelProfile,
  channelId: string,
  purpose: LegacyPurpose,
  displayName: string,
): ModelProfile {
  return {
    id: profile.id,
    channelId,
    displayName,
    remoteModelId: typeof profile.model === 'string' ? profile.model : profile.id,
    ...purpose,
    fillUsage: Array.isArray(profile.fillUsage)
      ? profile.fillUsage.filter((value): value is string => typeof value === 'string')
      : [],
    ...(typeof profile.contextWindow === 'number' ? { contextWindow: profile.contextWindow } : {}),
    ...(typeof profile.rpmLimit === 'number' ? { rpmLimit: profile.rpmLimit } : {}),
    ...(profile.usageScope === 'cache-included' || profile.usageScope === 'cache-excluded'
      ? { usageScope: profile.usageScope }
      : {}),
  };
}

function migrateLegacyModels(raw: Partial<ModelProfileDoc>): ModelProfileDoc {
  const bindings = bindingsOf(raw.bindings);
  const currentId = typeof raw.currentId === 'string' ? raw.currentId : null;
  const profiles = legacyProfilesOf(raw);
  const secrets = legacySecretsOf((raw as { secrets?: unknown }).secrets);
  const channels: ModelChannel[] = [];
  const channelSecrets: Record<string, string> = {};
  const channelByConnection = new Map<string, string>();
  const channelNames = new Map<string, number>();
  const aliases = new Map<string, Map<string, number>>();
  const migratedProfiles: ModelProfile[] = [];

  for (const profile of profiles) {
    const baseUrl = normalizedBaseUrl(profile.baseUrl);
    const secret = secrets[profile.id] ?? '';
    const connection = `${baseUrl}\u0000${secret}`;
    let channelId = channelByConnection.get(connection);
    if (channelId === undefined) {
      channelId = `channel-${profile.id}`;
      channelByConnection.set(connection, channelId);
      const baseName = channelNameOf(baseUrl);
      channels.push({
        id: channelId,
        displayName: uniqueChannelName(baseName, channelNames),
        protocol: 'openai-compatible',
        baseUrl,
        auth: legacyChannelAuth(secret),
      });
      if (secret !== '') {
        channelSecrets[channelId] = secret;
      }
    }
    const requestedAlias =
      typeof profile.displayName === 'string' && profile.displayName.trim() !== ''
        ? profile.displayName
        : profile.id;
    const channelAliases = aliases.get(channelId) ?? new Map<string, number>();
    aliases.set(channelId, channelAliases);
    const aliasCount = (channelAliases.get(requestedAlias) ?? 0) + 1;
    channelAliases.set(requestedAlias, aliasCount);
    const displayName =
      aliasCount === 1 ? requestedAlias : `${requestedAlias} (${String(aliasCount)})`;
    migratedProfiles.push(
      profileFromLegacy(
        profile,
        channelId,
        legacyPurposeOf(profile, currentId, legacyClaimsOf(raw, profile.id)),
        displayName,
      ),
    );
  }
  return { currentId, bindings, channels, profiles: migratedProfiles, channelSecrets };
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
  await docs.write(
    SYSTEM_CONFIG_KEY,
    JSON.stringify({ ...config, version: readableVersionOf(config.version) }, null, 2),
  );
}

const mutationTails = new WeakMap<DocStore, Promise<void>>();

async function locallyMutateSystemConfig<Result>(
  docs: DocStore,
  task: () => Promise<Result>,
): Promise<Result> {
  const previous = mutationTails.get(docs) ?? Promise.resolve();
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  mutationTails.set(docs, tail);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (mutationTails.get(docs) === tail) {
      mutationTails.delete(docs);
    }
  }
}

/**
 * 系统配置整份文档的统一读改写入口。模型、扩展与工作区登记都必须走这里，不能各自
 * 建队列：它们最终覆盖的是同一份 `config.json`。本地存储提供跨进程临界区；其余后端
 * 缺少该能力时至少在同一 `DocStore` 实例内串行，并由部署方承担单写者约束。
 */
export async function mutateSystemConfig<Result>(
  docs: DocStore,
  mutate: (
    current: SystemConfig,
  ) =>
    | { readonly config: SystemConfig; readonly result: Result }
    | Promise<{ readonly config: SystemConfig; readonly result: Result }>,
): Promise<Result> {
  const task = async (): Promise<Result> => {
    const changed = await mutate(await readSystemConfig(docs));
    await writeSystemConfig(docs, changed.config);
    return changed.result;
  };
  return docs.runExclusive === undefined
    ? locallyMutateSystemConfig(docs, task)
    : docs.runExclusive(SYSTEM_CONFIG_KEY, task);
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

/** 工作区列表只消费可见登记；隐藏是展示状态，不是删除。 */
export function visibleWorkspaceEntries(config: SystemConfig): readonly WorkspaceEntry[] {
  return config.workspaces.filter((one) => one.hidden !== true);
}
