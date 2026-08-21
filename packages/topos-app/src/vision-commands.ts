import type { HostBridge } from './host-bridge.js';

/**
 * 视觉模型是**单独指定**的那一个档案：看图是另一次外发，把哪张截图发给谁要用户点头，
 * 不该跟着主力模型走。
 *
 * 单开一个模块是行数逼出来的（`host-commands.ts` 顶着 500 行上限），但这条线本来就该在：
 * 读写的是"哪个档案负责看图"这一件事，与工作区、会话、资料库都不相干。
 */
/** 当前指定给看图用的那个模型档案。没配过就是 `null`。 */
export async function readVisionModel(bridge: HostBridge): Promise<string | null> {
  const reply = await bridge.call('model.vision').catch(() => null);
  const id = (reply as { visionId?: unknown } | null)?.visionId;
  return typeof id === 'string' ? id : null;
}

/** 指定（或取消指定）视觉模型。 */
export async function pickVisionModel(bridge: HostBridge, profileId: string | null): Promise<void> {
  await bridge.call('model.set-vision', profileId === null ? {} : { profileId });
}

/**
 * 当前指定给**生图**用的那个模型档案。没配过就是 `null`。
 *
 * **与看图那一格并列，不是同一个。** 「能识图的模型一般也能生图」不成立：Claude 全系
 * 不生图；GPT-4o 看得了图，生图要 `gpt-image-1` 走另一个端点。合成一格的后果很具体
 * ——设置页显示「已配置」，第一次生图返回 404。
 */
export async function readImageGenModel(bridge: HostBridge): Promise<string | null> {
  const reply = await bridge.call('model.image-gen').catch(() => null);
  const id = (reply as { imageGenId?: unknown } | null)?.imageGenId;
  return typeof id === 'string' ? id : null;
}

/** 指定（或取消指定）生图模型。 */
export async function pickImageGenModel(
  bridge: HostBridge,
  profileId: string | null,
): Promise<void> {
  await bridge.call('model.set-image-gen', profileId === null ? {} : { profileId });
}
