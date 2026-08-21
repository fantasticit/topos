/**
 * 「指定给看图用的那个模型档案」在桌面宿主这一侧的读写。
 *
 * **真正把图发出去的那一份不在这里**：它是 `@topos/core` 的 `visionPortOf`，两个组合根
 * 共用同一份（模型档案本来就写着「三端共读同一份」）。这个文件从前有一个 `visionSeamOf`
 * 干同样的事，而它**全仓零产线调用者**——彼时真正在跑的是那条已经退役的子进程视觉插件，
 * 凭据靠 `TOPOS_VISION_*` 三个环境变量穿进子进程。搬走的同时那条特例整条消失。
 *
 * 留在这里的两件事是 core 不该知道的那一半：**把「没有」翻译成本宿主的错误形态**
 * （带 `rpcCode` 的 JSON-RPC 错误），以及读写这份宿主级文档。
 */
import { selectImageGenModel, selectVisionModel } from '@topos/core';
import type { DocStore, ModelProfileDoc } from '@topos/core';

import { HostError } from './errors.js';
import { readModelDoc, writeModelDoc } from './model-doc.js';

/** 当前指定给视觉用的那个档案 id。没配过就是 `null`。 */
export async function readVisionId(docs: DocStore): Promise<string | null> {
  return (await readModelDoc(docs)).visionId ?? null;
}

/** 当前指定给生图用的那个档案 id。没配过就是 `null`。**与看图那格并列，不是同一个。** */
export async function readImageGenId(docs: DocStore): Promise<string | null> {
  return (await readModelDoc(docs)).imageGenId ?? null;
}

/**
 * 指定（或取消指定）视觉模型。
 *
 * **指向不存在的档案要当场报错**，不许悄悄写进去：写进去之后，用户在设置里看到的是
 * "已配置"，而第一次用图才发现它指向一个早就删掉的档案。
 */
export async function setVisionModel(docs: DocStore, profileId: string | null): Promise<void> {
  await writePointer(docs, selectVisionModel, profileId);
}

/**
 * 指定（或取消指定）生图模型。
 *
 * **两格分开写**：它们是两次不同的授权（看图的模型与生图的模型往往不是同一个，
 * 论证在 core 的 `imageGenId` 上）。共用一次写入的话，指定生图会顺手改掉看图那一格。
 */
export async function setImageGenModel(docs: DocStore, profileId: string | null): Promise<void> {
  await writePointer(docs, selectImageGenModel, profileId);
}

/**
 * 两格共用的那一次读改写：**core 说不成立就当场报错，不许悄悄写进去**。
 *
 * 悄悄写进去的现象很具体——设置页显示「已配置」，而第一次用它才报「没有这个档案」，
 * 那时用户早就忘了自己删过一个档案。
 */
async function writePointer(
  docs: DocStore,
  select: (doc: ModelProfileDoc, profileId: string | null) => ModelProfileDoc | null,
  profileId: string | null,
): Promise<void> {
  const next = select(await readModelDoc(docs), profileId);
  if (next === null) {
    throw new HostError('INVALID_PARAMS', `没有这个模型档案：${String(profileId)}`, {
      rpcCode: -32602,
    });
  }
  await writeModelDoc(docs, next);
}
