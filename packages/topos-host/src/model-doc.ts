/**
 * 模型档案的宿主侧薄封装。
 *
 * **档案本身住在 core**（`composition/model-profiles.ts`）：命令行与桌面端读的必须是
 * 同一份，各存一份的下场是"我在桌面端配好的模型"在命令行里根本不存在。
 *
 * 这一层只做一件 core 不该做的事：**把"没有"翻译成本宿主的错误形态**。core 对
 * "选了个不存在的档案""还没配过模型"一律返回 `null`，因为命令行要的是退出码加一句
 * 人话，桌面端要的是一个带 `rpcCode` 的 JSON-RPC 错误——core 两个都不该知道。
 */
import {
  currentModelProfile,
  listModelProfiles as listProfiles,
  readSystemConfig,
  selectModelProfile,
  upsertModelProfile as upsertProfile,
  writeSystemConfig,
  type ListedModelProfile,
  type ModelProfile,
  type ModelProfileDoc,
} from '@topos/core';
import type { DocStore } from '@topos/core';

import { HostError } from './errors.js';
import { requiredString } from './json-rpc.js';

/*
 * `listProfiles` 转出去是因为 `index.ts` 把它摆在本包的公开面上。
 *
 * **`upsertProfile` 此前也在这里转出，现在没了**：它唯一的消费者是 `host.ts` 的
 * `upsertModel`，而那件事已经搬进本文件（`upsertModelFor`）。留着一条零消费者的
 * 转出，下一个人会以为它是公开契约的一部分。
 */
export { listModelProfiles as listProfiles } from '@topos/core';

/**
 * 模型档案住在 `<home>/config.json` 的 `models` 段。
 *
 * **不再是 `users/<uid>/models.json`**：那份文件只有桌面端读，命令行读的是自己的
 * `cli/config.json`，于是"我在桌面端配好的模型"在命令行里根本不存在。两个宿主
 * 读同一个文件，这件事才成立。
 *
 * 读写整份配置而不是只读 `models` 段：工作空间登记与模型在同一份文件里，
 * 只写回一段会把另一段抹掉。
 */
export async function readModelDoc(docs: DocStore): Promise<ModelProfileDoc> {
  return (await readSystemConfig(docs)).models;
}

export async function writeModelDoc(docs: DocStore, doc: ModelProfileDoc): Promise<void> {
  const config = await readSystemConfig(docs);
  await writeSystemConfig(docs, { ...config, models: doc });
}

/** 列出去的那一份带没带密钥。**审计用**：带上就等于把密钥发给每个连上来的客户端。 */
export function hasSecret(listed: readonly ListedModelProfile[]): boolean {
  return listed.some((profile) => typeof (profile as { apiKey?: unknown }).apiKey === 'string');
}

/** 选中一个档案。core 返回 `null` 即"没有这个档案"，在这一层变成一条 RPC 错误。 */
export function selectProfile(doc: ModelProfileDoc, profileId: string): ModelProfileDoc {
  const next = selectModelProfile(doc, profileId);
  if (next === null) {
    throw new HostError(
      'MODEL_NOT_FOUND',
      `模型档案 ${profileId} 不存在，无法选用。` +
        '它可能已被删除。请在「设置 → 模型」中另选一个已保存的模型档案。',
    );
  }
  return next;
}

/**
 * 这次运行该用哪个端点。
 *
 * 两种"没有"（没选过、选中的档案已删）在 core 那边都是 `null`，这里合成同一条错误：
 * 对用户来说处置是同一个——去把模型选好。`rpcCode` 让界面认得出它，从而弹配置面板
 * 而不是一句泛化的失败。
 *
 * **没配密钥不再走这条路**：本地端点不校验凭据，而这句话会把那类用户支去填一个端点
 * 根本不看的东西。云端点缺凭据由端点自己回一条鉴权失败，那条说得比这条准。
 */
export function currentTransportParts(doc: ModelProfileDoc): {
  profile: ModelProfileDoc['profiles'][number];
  apiKey: string;
} {
  const current = currentModelProfile(doc);
  if (current === null) {
    throw new HostError(
      'MODEL_NOT_CONFIGURED',
      '尚未选择要使用的模型，无法发起请求。请在「设置 → 模型」中添加模型，' +
        '再从输入框的模型选择器中选择它。',
      { rpcCode: -32003 },
    );
  }
  return { profile: current.profile, apiKey: current.apiKey };
}

/**
 * 上下文窗口（token）。**没给就是没给**——那是今天所有既有档案的形态，
 * 也是「整块不装」的入口。
 *
 * 给了却不是正整数就当场拒，不静默丢：丢掉的话 `config.json` 里会留下一个
 * 看着已配好、实则永远不生效的数，用户以为自己开好了上下文管理，而它一句话都不会说。
 * 运行那一侧还有一道同样的判（`run-driver.ts` 的 `contextConfigOf`），因为这份文件
 * 用户手改得到，而 core 对非正整数是**装配期抛**——那会把每一次运行都带走。
 */
function contextWindowOf(value: unknown): { readonly contextWindow?: number } {
  if (value === undefined) {
    return {};
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new HostError('INVALID_PARAMS', '「上下文窗口」需填写正整数 token 数；留空表示不限制。', {
      rpcCode: -32602,
    });
  }
  return { contextWindow: value };
}

/**
 * 每分钟请求数上限。与 `contextWindow` 逐条同理：给了却不是正整数就当场拒，不静默丢
 * ——丢掉的话配置里会留下一个看着已配好、实则永远不生效的数，而用户以为限流开着，
 * 直到又一次撞上 429 才发现。
 */
function rpmLimitOf(value: unknown): { readonly rpmLimit?: number } {
  if (value === undefined) {
    return {};
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new HostError('INVALID_PARAMS', '「每分钟请求数上限」需填写正整数；留空表示不限流。', {
      rpcCode: -32602,
    });
  }
  return { rpmLimit: value };
}

/**
 * 把 `model.upsert` 的参数解析成一份档案。
 *
 * 住在这一层而不是 `control.ts`：那份文件只该管方法表与派发，而"一份档案由哪些
 * 字段构成、哪些值算合法"是模型档案自己的事——它也已经顶到单文件行数上限了。
 */
export function profileFromParams(params: Record<string, unknown>): ModelProfile {
  const fill = params.fillUsage;
  return {
    id: requiredString(params, 'id'),
    displayName: requiredString(params, 'displayName'),
    baseUrl: requiredString(params, 'baseUrl'),
    model: requiredString(params, 'model'),
    fillUsage: Array.isArray(fill)
      ? fill.filter((item): item is string => typeof item === 'string')
      : [],
    ...contextWindowOf(params.contextWindow),
    ...rpmLimitOf(params.rpmLimit),
    ...(params.usageScope === 'cache-included' || params.usageScope === 'cache-excluded'
      ? { usageScope: params.usageScope }
      : {}),
  };
}

/*
 * ── 档案面的四件事 ────────────────────────────────────────────────────────
 *
 * 从 `host.ts` 搬过来的：那份文件顶到了 `max-lines` 的 500 行上限，而这四件事
 * 本来就属于这里——它们全是「读一次档案、算一下、写回去」，与上面那几个纯函数
 * 是同一摊。宿主类留一行转发，公开面一个字没变（28 个调用点因此不用动）。
 *
 * **入参是 `DocStore` 不是宿主**：这样它们在用例里不必立起一个宿主，也不会有人
 * 顺手在这里读别的宿主状态——那正是「一个文件慢慢长到 500 行」的起点。
 */

/** 有哪些档案、这一刻默认用哪个。 */
export async function listModelsFor(docs: DocStore) {
  const doc = await readModelDoc(docs);
  return { currentId: doc.currentId, profiles: listProfiles(doc) };
}

/** 存一份档案（新建或整条替换）。密钥与档案同文档，见 `composition/model-profiles.ts`。 */
export async function upsertModelFor(
  docs: DocStore,
  profile: ModelProfile,
  apiKey: string | undefined,
): Promise<{ id: string }> {
  await writeModelDoc(docs, upsertProfile(await readModelDoc(docs), profile, apiKey));
  return { id: profile.id };
}

/** 换全局默认档案。 */
export async function selectModelFor(docs: DocStore, profileId: string) {
  const next = selectProfile(await readModelDoc(docs), profileId);
  await writeModelDoc(docs, next);
  return { currentId: next.currentId };
}

/**
 * 这次运行该用哪个端点。
 *
 * 点名了档案就用那个，**且不改写全局默认**：界面上那个下拉在输入框旁边，用户挑的
 * 是「这一段对话用它」，不是「从此以后都用它」。改写全局的话，他开着的另一个会话会在
 * 下一轮悄悄换掉模型，而那边界面上显示的还是原来那个。
 *
 * 点了个不存在的档案**报错，不静默退回默认**——退回的话用户会以为自己用的是乙，
 * 而账单和结果都来自甲。
 */
export async function transportPartsFor(
  docs: DocStore,
  profileId?: string,
): Promise<ReturnType<typeof currentTransportParts>> {
  const doc = await readModelDoc(docs);
  return currentTransportParts(profileId === undefined ? doc : selectProfile(doc, profileId));
}
