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

/**
 * 一块能力声明「我要一个模型」的那份说明。**声明写在提供这块能力的包里**，
 * 宿主的能力块表只是引它——抄一个字面量的后果是整块能力安静地不装。
 *
 * `label` / `hint` 是**用户读得到的字**（它们会出现在「插件」页那张卡片上），
 * 按 `rules/user-facing-copy.md` 写。
 */
export interface ModelBindingSlot {
  /** 绑定表里的键。**由声明它的那一方拥有**，惯例是取该包的运行时命名空间。 */
  readonly key: string;
  readonly label: string;
  /** 可选槽未绑定时能力仍正常启用，仅关闭对应增强。 */
  readonly optional?: boolean | undefined;
  /** 这个模型会被拿去做什么。缺省即不多说一句。 */
  readonly hint?: string | undefined;
}

export interface ModelProfileDoc {
  /** 当前选中的档案 id。`null` = 没选过，**不是"随便挑一个"**。 */
  readonly currentId: string | null;
  /**
   * **哪一块能力指派了哪个档案**：绑定键 → 档案 id。
   *
   * 这里从前是两个具名字段（`visionId` / `imageGenId`）。换成一张表，因为具名字段让
   * core 认识「视觉」这个概念——一个领域无关的运行时，它的模型档案结构里写着某个插件
   * 的名字，而第三方插件想要一个自己的模型时唯一的路是回来改这个文件。
   *
   * **键 core 一个都不解释**，它只负责存、取、以及删档案时清掉悬空的那些。
   *
   * 与 `currentId` 并列而不是另起一份配置：这条纪律从两个具名字段那里**原样继承**，
   * 且理由比从前更清楚——绑定的值是一个**指向 `profiles` 的引用**，它和被引用的东西
   * 分居两份文件的话，「删一个档案要清掉指向它的引用」就成了一次分布式事务。
   * 端点与密钥仍然只有 `profiles` / `secrets` 这一个真相，本表一个字节的凭据都不存。
   */
  readonly bindings: Readonly<Record<string, string>>;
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
  bindings: Object.freeze({}),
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

/**
 * 删档案**连密钥一起删**：留下的那份没有任何用途，只是泄漏面。
 *
 * **指向它的绑定一并清掉**：留一个悬空 id，现象是能力页显示「已配置」，而第一次用它
 * 才报「没有这个档案」——那时用户早忘了自己删过一个档案。
 *
 * 这里从前是**两行显式赋值**（每个具名指针一行），旁边写着「加字段忘了列一行，删任何
 * 一个无关档案都会把它顺手抹掉」。换成一次 filter 之后，**再加一块要模型的能力不需要
 * 回来改这个函数**——那条坑随具名字段一起消失了。
 */
export function removeModelProfile(doc: ModelProfileDoc, profileId: string): ModelProfileDoc {
  const secrets = { ...doc.secrets };
  delete secrets[profileId];
  return {
    // 删掉的正是当前那个，当前就得清空——留一个悬空指针只会在下次运行时炸。
    currentId: doc.currentId === profileId ? null : doc.currentId,
    bindings: Object.fromEntries(Object.entries(doc.bindings).filter(([, id]) => id !== profileId)),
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
 * 两种情况是 `null`，且都不该被兜底成"挑一个"：没选过、选中的档案已经删了。
 *
 * **没配密钥不在此列。** 本地端点（Ollama、LM Studio、vLLM 这些）压根不校验凭据，
 * 而这里曾经把"密钥非空"当作可用的必要条件——于是用户把地址与模型名都配好，界面
 * 仍然一路报「尚未配置可用的模型」，且那句话让人去填一个那个端点根本不看的东西。
 *
 * 换来的代价说清楚：**云端点忘填密钥不再当场拦**，而是由端点回一条鉴权失败。那条
 * 失败点名的就是凭据，不会把人引向别处；而反过来的代价是整类本地端点用不了。
 */
export function currentModelProfile(
  doc: ModelProfileDoc,
): { readonly profile: ModelProfile; readonly apiKey: string } | null {
  if (doc.currentId === null) {
    return null;
  }
  const profile = doc.profiles.find((one) => one.id === doc.currentId);
  if (profile === undefined) {
    return null;
  }
  return { profile, apiKey: doc.secrets[profile.id] ?? '' };
}

/**
 * 带凭据的请求头。**空密钥不发 `Authorization`。**
 *
 * 与 `model/openai/transport.ts` 的 `credentialOptions` 是同一条判据：发一个 `Bearer `
 * 空值，等于告诉端点"我带了凭据，只是它是空的"——那是两件不同的事，而有些端点对前者的
 * 回答是 401。放开"密钥必填"之后，`boundModelProfile` 对无密钥档案给的正是空串，
 * 于是每一条手写 `fetch` 的路都得过这一关。
 *
 * 住在这里而不是各写一份：它回答的是"这份档案的凭据怎么用"，与档案本身同一个主人。
 */
export function credentialHeaders(apiKey: string): Readonly<Record<string, string>> {
  return apiKey.trim() === '' ? {} : { Authorization: `Bearer ${apiKey}` };
}

/**
 * 指派（或取消指派）一块能力要用的模型档案。
 *
 * **`null` 是"取消指派"，永远成立**；指向一个不存在的档案不成立，返回 `null`——
 * 由宿主决定这算不算错误、怎么报（与 `selectModelProfile` 同规矩）。悄悄收下一个悬空
 * id 的后果是能力页显示「已配置」，而第一次用它才报「没有这个档案」。
 *
 * **取消指派是把那个键删掉，不是留一个空值。** 留空值的话，「没指派过」与「指派过又
 * 取消了」在表里长得不一样，而对每一个消费者来说它们是同一件事——两种形态迟早有一处
 * 只处理了其中一种。
 */
export function selectModelBinding(
  doc: ModelProfileDoc,
  key: string,
  profileId: string | null,
): ModelProfileDoc | null {
  if (profileId !== null && !doc.profiles.some((one) => one.id === profileId)) {
    return null;
  }
  const bindings = { ...doc.bindings };
  if (profileId === null) {
    delete bindings[key];
  } else {
    bindings[key] = profileId;
  }
  return { ...doc, bindings };
}

/**
 * 取出一块能力被指派的那个档案与它的密钥。
 *
 * **两种"没有"都给 `undefined`**：没指派过、指派的档案已经删了。
 *
 * **密钥为空不算没有**，与 {@link currentModelProfile} 同一条理由：本地端点不校验
 * 凭据，把密钥非空当作必要条件等于把整类本地端点挡在门外。
 */
export function boundModelProfile(
  doc: ModelProfileDoc,
  key: string,
): { readonly profile: ModelProfile; readonly apiKey: string } | undefined {
  const id = doc.bindings[key];
  if (id === undefined) {
    return undefined;
  }
  const profile = doc.profiles.find((one) => one.id === id);
  if (profile === undefined) {
    return undefined;
  }
  return { profile, apiKey: doc.secrets[id] ?? '' };
}
