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
  readSystemConfig,
  selectModelProfile,
  writeSystemConfig,
  type ListedModelProfile,
  type ModelProfileDoc,
} from '@topos/core';
import type { DocStore } from '@topos/core';

import { HostError } from './errors.js';

export {
  listModelProfiles as listProfiles,
  modelDocKey,
  upsertModelProfile as upsertProfile,
} from '@topos/core';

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
    throw new HostError('MODEL_NOT_FOUND', `模型档案 ${profileId} 不存在。`);
  }
  return next;
}

/**
 * 这次运行该用哪个端点。
 *
 * 三种"没有"（没选过、选中的档案已删、密钥没配）在 core 那边都是 `null`，这里合成
 * 同一条错误：对用户来说处置是同一个——去把模型配好。`rpcCode` 让界面认得出它，
 * 从而弹配置面板而不是一句泛化的失败。
 */
export function currentTransportParts(doc: ModelProfileDoc): {
  profile: ModelProfileDoc['profiles'][number];
  apiKey: string;
} {
  const current = currentModelProfile(doc);
  if (current === null) {
    throw new HostError('MODEL_NOT_CONFIGURED', '没有可用的当前模型档案。', { rpcCode: -32003 });
  }
  return { profile: current.profile, apiKey: current.apiKey };
}
