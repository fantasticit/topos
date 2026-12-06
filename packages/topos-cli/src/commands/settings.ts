/**
 * 配置的**第二个来源**：落盘的设置，以及它与环境变量的合并。
 *
 * `config.ts` 那份契约一个字不改——它仍然只认环境变量，仍然是同步纯函数，
 * 十六处调用一处不动。本模块加在它外面：读文档、逐字段合并、把结果连同
 * **每一项的出处**一起交出去。
 *
 * ## 三条裁决
 *
 * **1. 优先级照抄 `ws.ts`：环境变量 > 落盘设置 > 内置默认。**
 * 判据是"谁说得更近"——环境变量是这一条命令上的话，落盘设置是上一次的话。
 * 这条在本仓库已经有一个消费者（`resolveWorkspaceId`），再定一套只会让
 * 「为什么这次跑的不是我配的那个」变成一个要翻两处规矩才答得出的问题。
 *
 * **2. 合并逐字段，不是整块。** `TOPOS_MODEL=x topos run …` 是命令行上最常见的
 * 一次性覆盖；整块替换会让它连密钥一起丢掉，然后报"缺少模型端点配置"。
 *
 * **3. `AGENT_HOME` 单独走引导文件。** 它有鸡生蛋：配置文档住在 `AGENT_HOME` 里，
 * 而根的位置本身要可配。引导文件因此固定在 `~/.topos/home.json`，用 `node:fs`
 * 直读——`DocStore` 要先知道根在哪才建得出来，这一步用不上它。
 *
 * 不经接缝碰盘的地方**一共两处**，各有各的理由：这一处是鸡生蛋，另一处是
 * `scaffold.ts`（它用 `writeFile(..., {flag:'wx'})` 把"文件在不在"与"写下去"合成
 * 一次系统调用；换成 `DocStore.exists` + `write` 会在两步之间开一个窗口，而那
 * 正是"不覆盖用户改过的样例"这条纪律要守的东西）。除这两处，状态一律走
 * `runtime.docs`。
 */
import {
  MAIN_MODEL_REQUIREMENTS,
  bootstrapFile,
  currentModelProfile,
  isModelCompatible,
  readBootstrap,
  readSystemConfig,
  writeBootstrap,
  type BootstrapDeps,
  type ChatModelDefaults,
  type ModelModality,
  type ModelProfileDoc,
  type ProcessContext,
  type ResolvedModelProfile,
} from '@topos/core';
import type { SettingSource, SettingSources } from '@topos/doctor';
import { resolveThinking, type ThinkingRequest } from '@topos/core/thinking';

import {
  DEFAULT_USER_ID,
  DEFAULT_WORKSPACE_ID,
  ENV_KEYS,
  readConfig,
  type EnvTable,
  type ModelEndpointConfig,
  type ToposConfig,
} from './config.js';
import { openProcess } from './runtime.js';
import { readSelection } from './ws.js';

/** 落盘设置的文档键。与 `cli/selection.json` 做邻居：都是宿主自己的状态。 */
export const CLI_CONFIG_DOC_KEY = 'cli/config.json';

/**
 * 一项设置最终由谁定的，以及端点三项各自的出处。**只进展示与自检**，不参与任何判定。
 *
 * 定义**住在 `@topos/doctor`**，这里只转出：桌面端也要报出处，而自检事实
 * （`EndpointFacts.sources`）本来就带着它。两份定义必然漂移，而漂移那天，
 * 同一台机器上两个客户端会对"这个密钥来自哪儿"给出不同的词。
 */
export type { SettingSource, SettingSources };

/** 落盘的模型设置。三项必填之外都是可选项，向导不问，手工编辑得上。 */
export interface StoredModelSettings {
  readonly baseUrl?: string | undefined;
  readonly apiKey?: string | undefined;
  readonly model?: string | undefined;
  readonly contextWindow?: number | undefined;
  readonly usageScope?: string | undefined;
  /** `TOPOS_MODEL_FILL_USAGE` 的原样字符串，解析仍归 `config.ts` 那一处。 */
  readonly fillUsage?: string | undefined;
}

export interface CliConfigDoc {
  readonly userId?: string | undefined;
  readonly model?: StoredModelSettings | undefined;
}

export interface ResolvedSettings extends ToposConfig {
  readonly modelConfigurationError?: string;
  readonly sources: SettingSources;
  readonly chatModelDefaults: Pick<
    ChatModelDefaults,
    'temperature' | 'topP' | 'maxOutputTokens'
  > & {
    thinking?: ThinkingRequest;
    /** 档案的输入模态；含 `image` 时 `Read` 把图片作为图像交给模型。 */
    modelInputModalities?: readonly ModelModality[];
  };
  /**
   * 读配置过程中的异常。**绝不静默**：一个坏掉的配置文档若被当成"没配过"，
   * 用户看到的是「我明明配过密钥」与「缺少模型端点配置」同时成立。
   */
  readonly warnings: readonly string[];
}

function chatDefaultsOf(
  profile: ResolvedModelProfile | undefined,
  includeThinking: boolean,
): ResolvedSettings['chatModelDefaults'] {
  if (profile?.defaults.purpose !== 'chat') {
    return {};
  }
  const { temperature, topP, maxOutputTokens } = profile.defaults;
  const thinking = includeThinking ? resolveThinking(profile.thinking) : undefined;
  return {
    modelInputModalities: profile.inputModalities,
    ...(typeof temperature === 'number' ? { temperature } : {}),
    ...(typeof topP === 'number' ? { topP } : {}),
    ...(typeof maxOutputTokens === 'number' ? { maxOutputTokens } : {}),
    ...(thinking === undefined ? {} : { thinking }),
  };
}

function selectedChatDefaults(
  profile: ResolvedModelProfile | undefined,
  explicitModel: string | undefined,
  baseUrl: string | undefined,
): ResolvedSettings['chatModelDefaults'] {
  return explicitModel !== undefined && explicitModel !== profile?.remoteModelId
    ? {}
    : chatDefaultsOf(profile, baseUrl === profile?.baseUrl);
}

function contextWindowForModel(
  profile: ResolvedModelProfile | undefined,
  stored: StoredModelSettings,
  explicitModel: string | undefined,
): number | undefined {
  const matches = (candidate: string | undefined): boolean =>
    explicitModel === undefined || explicitModel === candidate;
  const sharedWindow = matches(profile?.remoteModelId) ? profile?.contextWindow : undefined;
  const storedWindow = matches(stored.model) ? stored.contextWindow : undefined;
  return sharedWindow ?? storedWindow;
}

function modelConfigurationWarnings(error: string | undefined): readonly string[] {
  return error === undefined ? [] : [error];
}

function modelDefaultsResult(
  profile: ResolvedModelProfile | undefined,
  explicitModel: string | undefined,
  baseUrl: string | undefined,
): Pick<ResolvedSettings, 'chatModelDefaults' | 'modelConfigurationError'> {
  try {
    return { chatModelDefaults: selectedChatDefaults(profile, explicitModel, baseUrl) };
  } catch (error) {
    return {
      chatModelDefaults: {},
      modelConfigurationError: error instanceof Error ? error.message : String(error),
    };
  }
}

/** 诊断与设置读取可继续，真正启动模型请求前必须阻止无效配置。 */
export function assertModelSettings(
  config: Pick<ResolvedSettings, 'modelConfigurationError'>,
): void {
  if (config.modelConfigurationError !== undefined) {
    throw new Error(config.modelConfigurationError);
  }
}

/**
 * 引导文件那一套**已下沉到 `@topos/core`**，这里只转出。
 *
 * 下沉的理由是它跨宿主：桌面那边完全不知道它的存在（Tauri 起 sidecar 时一个参数
 * 都不传），于是两端连数据根都不是同一个。抄一份到那边必然漂移，所以搬到了
 * 布局契约该在的地方。本包的转出面不变——`commands/index.ts` 与用例都按原名引用。
 */
export { bootstrapFile, readBootstrap, writeBootstrap, type BootstrapDeps };

/**
 * 引导文件的两个便捷读法。
 *
 * 它们只是 `readBootstrap` 的投影，**留在宿主这一层**：`@topos/core` 的转出面
 * 越小越好，而"只要其中一项"是调用方的方便，不是布局契约的一部分。
 */
export function readBootstrapHome(deps?: BootstrapDeps): string | undefined {
  return readBootstrap(deps).home;
}

export function readBootstrapUser(deps?: BootstrapDeps): string | undefined {
  return readBootstrap(deps).user;
}

/** 只改数据根。**合并语义由 `writeBootstrap` 保证**，用户名不会被抹掉。 */
export function writeBootstrapHome(home: string, deps?: BootstrapDeps): void {
  writeBootstrap({ home }, deps);
}

/**
 * 本次该用哪个数据根：`TOPOS_HOME` > 引导文件 > 交给 core 落到 `~/.topos`。
 *
 * 返回 `undefined` 表示"不指定"，而不是"用当前目录"：core 的 `resolveAgentHome`
 * 才是默认值的唯一主人，这里再写一份 `~/.topos` 就有两份。
 */
export function resolveHome(env: EnvTable, deps?: BootstrapDeps): string | undefined {
  const explicit = env[ENV_KEYS.home];
  if (explicit !== undefined && explicit.trim() !== '') {
    return explicit.trim();
  }
  return readBootstrapHome(deps);
}

/**
 * 开一次进程上下文、读一份设置、关掉。
 *
 * 命令层要的就是这一句：它们既拿不到现成的 `ProcessContext`（有的命令根本不开），
 * 又必须在**开工作区之前**就知道用户名与端点。开销是一次对象装配，
 * 换来的是"读配置"在每条命令上写法一致——不一致的那一天，会有一条命令
 * 悄悄只认环境变量，而这件事没有任何现象。
 */
export async function loadSettings(env: EnvTable, deps?: BootstrapDeps): Promise<ResolvedSettings> {
  const runtime = openProcess({
    home: resolveHome(env, deps),
    ...(deps?.homedir === undefined ? {} : { homedir: deps.homedir }),
    env,
  });
  try {
    /*
     * **`deps` 必须一并传下去。**
     *
     * 从前只有 `resolveHome` 收到它：数据根被注入的 `homedir` 挪走了，而用户名那一路
     * 仍在读 `os.homedir()` 下真实的 `~/.topos/home.json`。结果是一个**只生效一半的
     * 注入**——数据落进了指定的数据根，却落在另一个用户目录下。
     *
     * 生产不传 `homedir`，两条路读的是同一个文件，所以这个洞不显形；一旦有谁真的
     * 靠它把两台机器的配置分开，就会得到一份半边对半边错的目录。
     */
    return await resolveSettings(runtime, env, deps);
  } finally {
    runtime.dispose();
  }
}

function parseDoc(raw: string | null): { doc: CliConfigDoc; warnings: readonly string[] } {
  if (raw === null) {
    return { doc: {}, warnings: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      doc: {},
      warnings: [`配置文档 ${CLI_CONFIG_DOC_KEY} 不是合法 JSON，本次按未配置处理。`],
    };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      doc: {},
      warnings: [`配置文档 ${CLI_CONFIG_DOC_KEY} 不是一个对象，本次按未配置处理。`],
    };
  }
  return { doc: parsed as CliConfigDoc, warnings: [] };
}

export async function readCliConfig(
  runtime: ProcessContext,
): Promise<{ doc: CliConfigDoc; warnings: readonly string[] }> {
  return parseDoc(await runtime.docs.read(CLI_CONFIG_DOC_KEY));
}

/**
 * 写落盘设置。**合并而不是覆盖**：只改模型的一次调用不该把用户名抹掉。
 *
 * 合并只做一层半（顶层字段 + `model` 里的字段）：再深的结构这份文档里没有，
 * 而一个通用深合并会把"删掉某一项"变成没法表达的操作。
 */
export async function writeCliConfig(runtime: ProcessContext, patch: CliConfigDoc): Promise<void> {
  const current = (await readCliConfig(runtime)).doc;
  const merged: CliConfigDoc = {
    ...current,
    ...patch,
    ...(current.model === undefined && patch.model === undefined
      ? {}
      : { model: { ...current.model, ...patch.model } }),
  };
  await runtime.docs.write(CLI_CONFIG_DOC_KEY, `${JSON.stringify(merged, null, 2)}\n`);
}

/** 非空字符串才算数。空串与全空白是"没填"，不是"填了个空的"。 */
function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 逐字段合并的那一步：环境变量赢，其次文件，最后没有。 */
function pick(
  fromEnv: string | undefined,
  fromFile: string | undefined,
): { value: string | undefined; source: SettingSource } {
  if (fromEnv !== undefined) {
    return { value: fromEnv, source: 'env' };
  }
  if (fromFile !== undefined) {
    return { value: fromFile, source: 'file' };
  }
  return { value: undefined, source: 'default' };
}

function endpointOf(
  base: { value: string | undefined; source: SettingSource },
  key: { value: string | undefined; source: SettingSource },
  model: { value: string | undefined; source: SettingSource },
  auth: 'bearer' | 'none',
): { endpoint: ModelEndpointConfig | undefined; missing: readonly string[] } {
  const missing = [
    ...(base.value === undefined ? [ENV_KEYS.baseUrl] : []),
    ...(auth === 'bearer' && key.value === undefined ? [ENV_KEYS.apiKey] : []),
    ...(model.value === undefined ? [ENV_KEYS.model] : []),
  ];
  return {
    endpoint:
      base.value !== undefined &&
      (auth === 'none' || key.value !== undefined) &&
      model.value !== undefined
        ? {
            baseUrl: base.value,
            apiKey: key.value ?? '',
            model: model.value,
            ...(auth === 'none' ? { auth } : {}),
          }
        : undefined,
    missing,
  };
}

/** 线上协议只随共用渠道走：环境变量与旧配置给的端点没有协议，一律按 OpenAI 形状。 */
function withSharedProtocol(
  endpoint: ModelEndpointConfig | undefined,
  baseUrlSource: SettingSource,
  shared:
    | {
        readonly protocol?: string | undefined;
        readonly credentialHeader?: string | undefined;
      }
    | undefined,
): ModelEndpointConfig | undefined {
  return endpoint !== undefined &&
    baseUrlSource !== 'env' &&
    shared?.protocol === 'anthropic-messages'
    ? {
        ...endpoint,
        protocol: 'anthropic-messages',
        ...(shared.credentialHeader === 'authorization'
          ? { credentialHeader: 'authorization' as const }
          : {}),
      }
    : endpoint;
}

function sharedApiProfileOf(doc: ModelProfileDoc): ReturnType<typeof currentModelProfile> {
  const current = currentModelProfile(doc);
  if (current !== null && current.profile.protocol !== 'local-client') {
    return current;
  }
  const previous = currentModelProfile({ ...doc, currentId: doc.previousApiId ?? null });
  return previous !== null &&
    previous.profile.protocol !== 'local-client' &&
    (previous.profile.purpose === 'unclassified' ||
      isModelCompatible(previous.profile, MAIN_MODEL_REQUIREMENTS))
    ? previous
    : null;
}

/**
 * 合并两个来源，交出这次运行真正要用的那份配置。
 *
 * 工作区**不在这里另存一份**——它仍然读 `cli/selection.json`（`ws use` 的落点）。
 * 两份工作区选择必然分叉，而分叉那天 `topos ws list` 打的星号会指向一个当前
 * 并没在用的工作区。
 */
export async function resolveSettings(
  runtime: ProcessContext,
  env: EnvTable,
  deps?: BootstrapDeps,
): Promise<ResolvedSettings> {
  const fromEnv = readConfig(env);
  const { doc, warnings } = await readCliConfig(runtime);
  const stored = doc.model ?? {};

  // 引导文件那一层垫在最后：它是**跨宿主**的用户名声明，桌面端也读它。
  const userId = pick(
    nonBlank(env[ENV_KEYS.user]),
    nonBlank(doc.userId) ?? readBootstrapUser(deps),
  );

  /*
   * **共用的模型档案**（`<home>/config.json` 的 `models` 段）：桌面端配的就是这一份。
   *
   * 它垫在环境变量之下、旧的 `cli/config.json` 之上：
   *
   *  - 环境变量最高，因为脚本化场景要能临时换个端点跑一次，而那不该污染共用档案；
   *  - 旧配置垫在最后，只为「升级之前配过」这一种情况留着——把它删掉等于一次升级
   *    把人的配置弄丢。
   *
   * 桌面选用本机客户端后，CLI 延用先前选择的 API 档案。没有可用档案时回落到旧配置。
   * **绝不随手挑一个档案顶上**：挑错端点的账单比一条报错贵得多。
   */
  const shared = sharedApiProfileOf((await readSystemConfig(runtime.docs)).models);

  const baseUrl = pick(
    nonBlank(env[ENV_KEYS.baseUrl]),
    nonBlank(shared?.profile.baseUrl) ?? nonBlank(stored.baseUrl),
  );
  const environmentApiKey = nonBlank(env[ENV_KEYS.apiKey]);
  const storedApiKey = nonBlank(stored.apiKey);
  // 共用渠道有显式认证方式；旧 CLI 配置与环境变量没有，因而以“是否提供密钥”保留旧语义。
  const auth =
    environmentApiKey !== undefined
      ? 'bearer'
      : (shared?.profile.auth ?? (storedApiKey === undefined ? 'none' : 'bearer'));
  const apiKey = pick(
    environmentApiKey,
    shared?.profile.auth === 'none' ? undefined : (nonBlank(shared?.apiKey) ?? storedApiKey),
  );
  const explicitModel = nonBlank(env[ENV_KEYS.model]);
  const model = pick(
    explicitModel,
    nonBlank(shared?.profile.remoteModelId) ?? nonBlank(stored.model),
  );
  const resolved = endpointOf(baseUrl, apiKey, model, auth);
  const { missing } = resolved;
  const endpoint = withSharedProtocol(resolved.endpoint, baseUrl.source, shared?.profile);
  // 模型预设属于那份稳定档案，`TOPOS_MODEL` 指向其他模型时没有这份预设。
  const modelDefaults = modelDefaultsResult(shared?.profile, explicitModel, endpoint?.baseUrl);

  const workspace = pick(nonBlank(env[ENV_KEYS.workspace]), await readSelection(runtime));

  // 用量三项：环境变量已由 `readConfig` 解析过；文件里的走同一个解析器补上，
  // **不在这里另写一份解析**——两份解析迟早对同一个 `cache` 给出不同答案。
  const window = contextWindowForModel(shared?.profile, stored, explicitModel);
  const sharedFill = Array.isArray(shared?.profile.fillUsage) ? shared.profile.fillUsage : [];
  const fallback = readConfig({
    [ENV_KEYS.fillUsage]:
      // **`fillUsage` 可能压根不在那份档案里**：`readSystemConfig` 只保证元素是
      // 带 id 的对象，逐字段的必填性只活在类型里。手改过、旧版本写的、第三方
      // 工具写的档案少这一个字段时，`.length` 会让**每一条命令**（含 doctor）
      // 以 "Cannot read properties of undefined" 退 1——用户连改配置的路都没有。
      sharedFill.length === 0 ? stored.fillUsage : sharedFill.join(','),
    [ENV_KEYS.contextWindow]: window === undefined ? undefined : String(window),
    [ENV_KEYS.usageScope]: shared?.profile.usageScope ?? stored.usageScope,
  });

  return {
    ...fromEnv,
    home: runtime.home,
    userId: userId.value ?? DEFAULT_USER_ID,
    workspaceId: workspace.value ?? DEFAULT_WORKSPACE_ID,
    endpoint,
    missing,
    ...modelDefaults,
    fillUsage: fromEnv.fillUsage.length > 0 ? fromEnv.fillUsage : fallback.fillUsage,
    contextWindow: fromEnv.contextWindow ?? fallback.contextWindow,
    usageScope: fromEnv.usageScope ?? fallback.usageScope,
    sources: {
      userId: userId.source,
      workspaceId: workspace.source,
      baseUrl: baseUrl.source,
      apiKey: apiKey.source,
      model: model.source,
    },
    warnings: [
      ...warnings,
      ...modelConfigurationWarnings(modelDefaults.modelConfigurationError),
      ...fromEnv.unknownFillUsage.map((one) => `认不出的补零字段：${one}`),
    ],
  };
}
