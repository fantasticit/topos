import { selectVisionModel, visionProfileOf, type ModelProfileDoc } from '@topos/core';
import type { DocStore } from '@topos/core';

import { HostError } from './errors.js';
import { readModelDoc, writeModelDoc } from './model-doc.js';

/**
 * 视觉接缝的桌面宿主实现：把图发给**用户指定的那个模型档案**。
 *
 * 三条纪律：
 *
 *  - **没配就没有接缝**（返回 `undefined`）。装配层据此不装那个工具——装上等于给模型
 *    一条"问了必然失败"的路，而它会反复重试直到把步数耗光。
 *  - **不拿主力模型顶上**。视觉是另一次外发，把哪张截图发给谁是用户要点头的事；
 *    替他默认一个端点，等于替他同意了一次他没同意的外发。
 *  - **端点没给正文就算失败**。回空串会让模型以为"这张图里没东西"，那是个假答案——
 *    与 `Read` 吐乱码属于同一类事故。
 *
 * 走 `fetch` 而不是复用 `createOpenAITransport`：那条传输层吃的是带出身戳的会话历史
 * （`ModelMessage` 的 `PROVENANCE`），而这里发的不是对话，是一次旁路问答。它的**结果**
 * 以工具返回值进历史，「模型可见即已记录」由那条路保证。
 */
const DEFAULT_PROMPT = '描述这张图片的内容。如果里面有文字，把文字原样列出来。';

/*
 * 返回类型**靠推断**，不写 `VisionSeam`：那个名字住在 core 的工具端口里，从根桶再导出
 * 一次只是为了给这一行注解用——而 TypeScript 是结构类型，装配点那边照样对得上。
 * 少一个导出，就少一处将来要跟着改的名字。
 */
export function visionSeamOf(doc: ModelProfileDoc, fetchImpl: typeof fetch = fetch) {
  const configured = visionProfileOf(doc);
  if (configured === undefined) {
    return undefined;
  }
  const { profile, apiKey } = configured;
  return {
    async describe(input: {
      readonly bytes: Uint8Array;
      readonly mediaType: string;
      readonly question?: string | undefined;
    }): Promise<string> {
      const base64 = Buffer.from(input.bytes).toString('base64');
      const response = await fetchImpl(`${profile.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: profile.model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: input.question ?? DEFAULT_PROMPT },
                {
                  type: 'image_url',
                  image_url: { url: `data:${input.mediaType};base64,${base64}` },
                },
              ],
            },
          ],
        }),
      });
      const text = await response.text();
      if (!response.ok) {
        // 状态码要带出去：模型据它分得清"没这个模型"与"密钥不对"。
        throw new Error(`视觉端点返回 ${String(response.status)}：${text.slice(0, 200)}`);
      }
      const content = contentOf(text);
      if (content === undefined || content === '') {
        throw new Error(`视觉端点没有回正文：${text.slice(0, 200)}`);
      }
      return content;
    },
  };
}

/** 从 OpenAI 兼容的回包里取那段话。解析不出来就是 `undefined`，由调用方报错。 */
function contentOf(raw: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices)) {
    return undefined;
  }
  const message = (choices[0] as { message?: { content?: unknown } } | undefined)?.message;
  return typeof message?.content === 'string' ? message.content : undefined;
}

/** 当前指定给视觉用的那个档案 id。没配过就是 `null`。 */
export async function readVisionId(docs: DocStore): Promise<string | null> {
  return (await readModelDoc(docs)).visionId ?? null;
}

/**
 * 指定（或取消指定）视觉模型。
 *
 * **指向不存在的档案要当场报错**，不许悄悄写进去：写进去之后，用户在设置里看到的是
 * "已配置"，而第一次用图才发现它指向一个早就删掉的档案。
 */
export async function setVisionModel(docs: DocStore, profileId: string | null): Promise<void> {
  const next = selectVisionModel(await readModelDoc(docs), profileId);
  if (next === null) {
    throw new HostError('INVALID_PARAMS', `没有这个模型档案：${String(profileId)}`, {
      rpcCode: -32602,
    });
  }
  await writeModelDoc(docs, next);
}
