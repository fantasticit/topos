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
import type { DocStore } from '../store/types.js';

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
  readonly usageScope?: 'cache-included' | 'cache-excluded' | undefined;
}

export interface ModelProfileDoc {
  /** 当前选中的档案 id。`null` = 没选过，**不是"随便挑一个"**。 */
  readonly currentId: string | null;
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
  profiles: Object.freeze([]),
  secrets: Object.freeze({}),
});

/** 档案文档在用户目录下的键。**只此一处**——两处拼键迟早拼出两个文件。 */
export function modelDocKey(userDir: string): string {
  return `${userDir}/models.json`;
}

/** 读不出来就是空的：**"这台机器还没配过模型"是正常状态**，不是异常。 */
export async function readModelProfiles(docs: DocStore, userDir: string): Promise<ModelProfileDoc> {
  const raw = await docs.read(modelDocKey(userDir));
  if (raw === null) {
    return EMPTY_MODEL_DOC;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ModelProfileDoc>;
    return {
      currentId: typeof parsed.currentId === 'string' ? parsed.currentId : null,
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      secrets: typeof parsed.secrets === 'object' && parsed.secrets !== null ? parsed.secrets : {},
    };
  } catch {
    /*
     * **坏掉的档案文档退回空的，不抛。**
     *
     * 与专家 / 团队配置刻意相反：那两者解析失败必须抛（兜底会让一个只读子代理带着
     * 写入工具跑起来）。这里退回空的代价只是"没有配过模型"——宿主会照常提示去配，
     * 而抛的代价是**整个客户端起不来**，用户连改配置的界面都进不去。
     */
    return EMPTY_MODEL_DOC;
  }
}

export async function writeModelProfiles(
  docs: DocStore,
  userDir: string,
  doc: ModelProfileDoc,
): Promise<void> {
  await docs.write(modelDocKey(userDir), JSON.stringify(doc));
}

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
