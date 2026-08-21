/**
 * 模型档案：**用户层的资产，三端共读同一份**。
 *
 * 在此之前有两套：命令行是单个端点（环境变量 + `cli/config.json`），桌面端是多档案
 * （`models.json` 带 `currentId`）。同一台机器上要配两遍，且配出来的东西**结构都不一样**，
 * 于是"我在桌面端配好的模型"在命令行里根本不存在。
 *
 * 统一到多档案那一份：单端点是它的退化形态（一个档案），反过来则丢掉了"有哪些可选"
 * 这件事——而那正是模型选择器要显示的东西。
 *
 * ## 三条纪律
 *
 *  1. **不替宿主决定失败怎么报**。选一个不存在的档案返回 `null`，不抛：命令行要的是
 *     一个退出码加一句人话，桌面端要的是一个 JSON-RPC 错误码，core 两个都不该知道。
 *  2. **没选过就是没选过**，绝不随手挑一个顶上。挑错端点的账单比一条报错贵得多。
 *  3. **列出去的那一份不带密钥**。它会经 RPC 走到界面；带上就等于把密钥发给了每一个
 *     连上来的客户端，而那条路上没有任何地方会拦。
 */

export interface ModelProfile {
  readonly id: string;
  /** 给人看的名字（模型选择器上显示的那一行）。 */
  readonly displayName: string;
  readonly baseUrl: string;
  /** 端点上的模型名，原样透传给传输层。 */
  readonly model: string;
  /** 允许补零的用量字段。**缺省空表**：不声明就不补零。 */
  readonly fillUsage: readonly string[];
  readonly contextWindow?: number | undefined;
  /**
   * 这个端点每分钟收几次请求（RPM）。**不给即不限流**，撞了走重试。
   *
   * 与 `contextWindow` 同一条理由：本端不猜，也不内置「端点 → 额度」表——不同套餐
   * 数字不同，而一张过期的表比没有表更危险（它让人以为限流生效了）。
   *
   * 这个数字**不是**直接交给装配点的：宿主要按「端点 + 凭证 + 额度」造出**同一个**
   * 闸的实例再交下去，否则并发的子代理各限各的，等于没限。
   */
  readonly rpmLimit?: number | undefined;
  readonly usageScope?: 'cache-included' | 'cache-excluded' | undefined;
}

export interface ModelProfileDoc {
  /** 当前选中的档案 id。`null` = 没选过，**不是"随便挑一个"**。 */
  readonly currentId: string | null;
  /**
   * 指定给**视觉**用的那个档案 id。`null` = 没配过。
   *
   * 与 `currentId` 并列而不是另起一份配置：视觉模型也是一个端点加一份密钥，复用同一套
   * 存储（同一份 0600 文档）才不会出现"密钥存在哪"的第二个真相——那正是 `models.json`
   * 被删掉的理由。**没配就是没配**：拿主力模型顶上等于把用户没同意的图发了出去。
   */
  readonly visionId?: string | null | undefined;
  /**
   * 指定给**生图**用的那个档案 id。`null` = 没配过。**与 `visionId` 并列，不是同一格。**
   *
   * 「能识图的模型一般也能生图」不成立：Claude 全系不生图；GPT-4o 看得了图，生图要
   * `gpt-image-1`，那是另一个模型、另一个端点（`POST /images/generations`）；只有
   * Gemini flash-image 那类能在 chat 里直接出图。**能不能、哪个模型、哪个端点**是三件
   * 各不相同的事，同一个 `visionId` 表达不了——按它设计的后果很具体：设置页显示
   * 「已配置」，第一次生图返回 404。
   *
   * 复用同一份 0600 文档的理由与 `visionId` 当初并列进来时一字不差：生图模型也是一个
   * 端点加一份密钥，另起一份配置就有了"密钥存在哪"的第二个真相。
   */
  readonly imageGenId?: string | null | undefined;
  readonly profiles: readonly ModelProfile[];
  /** 档案 id → 密钥。与档案同文档：`DocStore` 建文件即 0600，不留 chmod 窗口。 */
  readonly secrets: Readonly<Record<string, string>>;
}

/** 交给界面的形态：**没有密钥**，只说配没配。 */
export interface ListedModelProfile extends ModelProfile {
  readonly apiKeySet: boolean;
}

export const EMPTY_MODEL_DOC: ModelProfileDoc = Object.freeze({
  currentId: null,
  visionId: null,
  imageGenId: null,
  profiles: Object.freeze([]),
  secrets: Object.freeze({}),
});

/*
 * **这里曾经有 `modelDocKey` / `readModelProfiles` / `writeModelProfiles`。**
 *
 * 它们读写 `<userDir>/models.json`——那是被 `config.json` 取代掉的**旧落点**。
 * 删掉不只是清死代码：留着就是"模型配置在哪"的第二个真相，任何外部消费者调
 * `readModelProfiles` 都会拿到一份空文档，而真数据在 `config.json` 里。
 * 现役实现见 `composition/system-config.ts` 与 `@topos/host` 的 `model-doc.ts`。
 */

/** 交给界面的清单。**密钥在这里被摘掉**，只留一个布尔。 */
export function listModelProfiles(doc: ModelProfileDoc): readonly ListedModelProfile[] {
  return doc.profiles.map((profile) => ({
    ...profile,
    apiKeySet: nonEmpty(doc.secrets[profile.id]),
  }));
}

function nonEmpty(value: string | undefined): boolean {
  return typeof value === 'string' && value !== '';
}

/**
 * 新增或替换一个档案。
 *
 * `apiKey` 给 `undefined` 表示**这次不动密钥**，不是"把密钥清空"——后者会让一次
 * 改显示名的操作顺手把端点打死，而界面上看不出任何区别。
 */
export function upsertModelProfile(
  doc: ModelProfileDoc,
  profile: ModelProfile,
  apiKey: string | undefined,
): ModelProfileDoc {
  const rest = doc.profiles.filter((one) => one.id !== profile.id);
  const secrets = { ...doc.secrets };
  if (apiKey !== undefined) {
    secrets[profile.id] = apiKey;
  }
  return { ...doc, profiles: [...rest, profile], secrets };
}

/** 删档案**连密钥一起删**：留下的那份没有任何用途，只是泄漏面。 */
export function removeModelProfile(doc: ModelProfileDoc, profileId: string): ModelProfileDoc {
  const secrets = { ...doc.secrets };
  delete secrets[profileId];
  return {
    // 删掉的正是当前那个，当前就得清空——留一个悬空指针只会在下次运行时炸。
    currentId: doc.currentId === profileId ? null : doc.currentId,
    // 视觉那个指针同理。**这里是显式重建对象**：加字段忘了列一行，删任何一个无关档案
    // 都会把它顺手抹掉，而界面上看不出任何区别。
    visionId: doc.visionId === profileId ? null : (doc.visionId ?? null),
    // 生图那个指针，逐字同理。漏掉这一行的现象是**设置页显示已配置、一用就报
    // 「没有这个模型档案」**——而那时用户早就忘了自己删过一个档案。
    imageGenId: doc.imageGenId === profileId ? null : (doc.imageGenId ?? null),
    profiles: doc.profiles.filter((one) => one.id !== profileId),
    secrets,
  };
}

/** 选中一个档案。**不存在返回 `null`**，由宿主决定这算不算错误、怎么报。 */
export function selectModelProfile(
  doc: ModelProfileDoc,
  profileId: string,
): ModelProfileDoc | null {
  if (!doc.profiles.some((one) => one.id === profileId)) {
    return null;
  }
  return { ...doc, currentId: profileId };
}

/**
 * 当前这次运行该用哪个端点。
 *
 * 三种情况都是 `null`，且都不该被兜底成"挑一个"：没选过、选中的档案已经删了、
 * 档案在但密钥没配。**半份配置跑不起来**，而假装能跑的代价是一次真的模型调用失败。
 */
export function currentModelProfile(
  doc: ModelProfileDoc,
): { readonly profile: ModelProfile; readonly apiKey: string } | null {
  if (doc.currentId === null) {
    return null;
  }
  const profile = doc.profiles.find((one) => one.id === doc.currentId);
  const apiKey = profile === undefined ? undefined : doc.secrets[profile.id];
  if (profile === undefined || !nonEmpty(apiKey)) {
    return null;
  }
  return { profile, apiKey: apiKey as string };
}

/**
 * 一格指针指过去成不成立。**`null` 是"取消指定"，永远成立**；指向一个不存在的档案
 * 不成立（由调用方翻成 `null`，宿主再决定这算不算错误、怎么报）。
 *
 * 视觉与生图两格共用这一句判定：各写一份的话，某天其中一格会开始收下悬空 id，
 * 而现象要到用图 / 用生图的那一刻才现形。
 */
function pointerAllowed(doc: ModelProfileDoc, profileId: string | null): boolean {
  return profileId === null || doc.profiles.some((one) => one.id === profileId);
}

/**
 * 按 id 取档案与它的密钥。**没配、档案没了、或者没配密钥，都给 `undefined`**。
 *
 * 密钥为空也算没配：一次注定被端点拒的请求要花几十秒才回来，而那次拒绝说的还是
 * "没有凭据"——不如当场说清。视觉与生图两格共用这一句，理由同 `pointerAllowed`。
 */
function credentialsOf(
  doc: ModelProfileDoc,
  id: string | null,
): { readonly profile: ModelProfile; readonly apiKey: string } | undefined {
  if (id === null) {
    return undefined;
  }
  const profile = doc.profiles.find((one) => one.id === id);
  const apiKey = doc.secrets[id];
  if (profile === undefined || apiKey === undefined || apiKey === '') {
    return undefined;
  }
  return { profile, apiKey };
}

/**
 * 指定（或取消指定）视觉模型。**不存在返回 `null`**，与 `selectModelProfile` 同规矩。
 */
export function selectVisionModel(
  doc: ModelProfileDoc,
  profileId: string | null,
): ModelProfileDoc | null {
  return pointerAllowed(doc, profileId) ? { ...doc, visionId: profileId } : null;
}

/**
 * 指定（或取消指定）生图模型。**与视觉那格并列的第二格**，形态逐字相同。
 *
 * 不复用 `selectVisionModel`：两格是两次不同的授权，用户可能只配其中一样
 * （看图的模型与生图的模型往往不是同一个）。
 */
export function selectImageGenModel(
  doc: ModelProfileDoc,
  profileId: string | null,
): ModelProfileDoc | null {
  return pointerAllowed(doc, profileId) ? { ...doc, imageGenId: profileId } : null;
}

/** 取出视觉档案与它的密钥。三种"没有"都给 `undefined`，见 `credentialsOf`。 */
export function visionProfileOf(
  doc: ModelProfileDoc,
): { readonly profile: ModelProfile; readonly apiKey: string } | undefined {
  return credentialsOf(doc, doc.visionId ?? null);
}

/** 取出生图档案与它的密钥。形态与 `visionProfileOf` 逐字相同，读的是另一格。 */
export function imageGenProfileOf(
  doc: ModelProfileDoc,
): { readonly profile: ModelProfile; readonly apiKey: string } | undefined {
  return credentialsOf(doc, doc.imageGenId ?? null);
}
