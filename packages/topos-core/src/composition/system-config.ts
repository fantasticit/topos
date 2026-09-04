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

import {
  EMPTY_MODEL_DOC,
  MODEL_PURPOSES,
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
  const record = raw as Partial<ModelProfileDoc> & LegacyModelFields;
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

function v2ModelsOf(raw: Partial<ModelProfileDoc> & LegacyModelFields): ModelProfileDoc {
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
    channels: Array.isArray(raw.channels) ? raw.channels.filter(isRecordWithId<ModelChannel>) : [],
    profiles: Array.isArray(raw.profiles)
      ? raw.profiles.filter(isRecordWithId<ModelProfile>).map(normalizedV2Profile)
      : [],
    channelSecrets:
      typeof raw.channelSecrets === 'object' && raw.channelSecrets !== null
        ? (raw.channelSecrets as Record<string, string>)
        : {},
  };
}

function normalizedV2Profile(profile: ModelProfile): ModelProfile {
  const purpose = (MODEL_PURPOSES as readonly unknown[]).includes(profile.purpose)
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

function privateIpv4(hostname: string): boolean {
  const octets = hostname.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return false;
  }
  const [first, second] = octets as [number, number, number, number];
  return (
    first === 10 ||
    first === 127 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254)
  );
}

function localIpv6(hostname: string): boolean {
  return (
    hostname === '::1' ||
    hostname.startsWith('fc') ||
    hostname.startsWith('fd') ||
    /^fe[89ab]/.test(hostname)
  );
}

function localEndpointWithoutAuthentication(baseUrl: string): boolean {
  try {
    const hostname = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname === 'host.docker.internal' ||
      hostname === 'gateway.docker.internal' ||
      (hostname.includes(':') ? localIpv6(hostname) : privateIpv4(hostname))
    );
  } catch {
    return false;
  }
}

function legacyChannelAuth(baseUrl: string, secret: string): 'bearer' | 'none' {
  return secret !== '' || !localEndpointWithoutAuthentication(baseUrl) ? 'bearer' : 'none';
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
  readonly legacyImageGenerationRoute?: 'chat' | 'images' | undefined;
}

function legacyPurposeOf(
  profile: LegacyModelProfile,
  currentId: string | null,
  bindings: Readonly<Record<string, string>>,
): LegacyPurpose {
  const purposes = new Set<Exclude<ModelPurpose, 'unclassified'>>();
  let imageInput = false;
  let imageOutput = false;
  let legacyImageGenerationRoute: 'chat' | 'images' | undefined;
  if (profile.id === currentId || bindings['topos.memory:organizer'] === profile.id) {
    purposes.add('chat');
  }
  if (bindings['topos.memory:embedding'] === profile.id) {
    purposes.add('embedding');
  }
  if (bindings['topos.image-understanding'] === profile.id) {
    purposes.add('chat');
    imageInput = true;
  }
  if (bindings['topos.image-generation'] === profile.id) {
    if (typeof profile.model === 'string' && /^gemini/i.test(profile.model)) {
      purposes.add('chat');
      imageOutput = true;
      legacyImageGenerationRoute = 'chat';
    } else {
      purposes.add('image-generation');
      legacyImageGenerationRoute = 'images';
    }
  }
  if (purposes.size !== 1) {
    return {
      purpose: 'unclassified',
      inputModalities: ['text'],
      outputModalities: ['text'],
      defaults: { purpose: 'unclassified' },
      ...(legacyImageGenerationRoute === undefined ? {} : { legacyImageGenerationRoute }),
    };
  }
  const purpose = [...purposes][0] as Exclude<ModelPurpose, 'unclassified'>;
  if (purpose === 'chat') {
    return {
      purpose,
      inputModalities: imageInput ? ['text', 'image'] : ['text'],
      outputModalities: imageOutput ? ['text', 'image'] : ['text'],
      defaults: { purpose },
      ...(legacyImageGenerationRoute === undefined ? {} : { legacyImageGenerationRoute }),
    };
  }
  if (purpose === 'image-generation') {
    return {
      purpose,
      inputModalities: ['text'],
      outputModalities: ['image'],
      defaults: { purpose },
      ...(legacyImageGenerationRoute === undefined ? {} : { legacyImageGenerationRoute }),
    };
  }
  return {
    purpose,
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose },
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

function migrateLegacyModels(raw: Partial<ModelProfileDoc> & LegacyModelFields): ModelProfileDoc {
  const bindings = foldLegacyBindings(bindingsOf(raw.bindings), raw);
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
        // v1 没有认证方式字段：本地兼容端点原本允许空密钥，公网端点则继续要求凭据。
        auth: legacyChannelAuth(baseUrl, secret),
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
        legacyPurposeOf(profile, currentId, bindings),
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
 * 系统配置整份文档的统一读改写入口。模型、MCP 与工作区登记都必须走这里，不能各自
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
