/**
 * 本包发出去的**扩展事件**：画完的一张图，在转录里长什么样。
 *
 * ## 它补的是什么
 *
 * `openspec/changes/topos-plugin-vision/tasks.md` 6.3 记着一个已知口子：「生成的图在转录里怎么呈现——本轮
 * 没做，工具只返回一个路径，用户要自己去文件里看」。工具返回值是**给模型看的**，
 * 它进模型历史，不进用户的眼睛：屏幕上只有一张写着「画图」的工具卡和一段被折叠的
 * 输出。于是「模型刚给我画了张图」这件事，用户得自己去文件管理器里确认。
 *
 * ## 走 L0 呈现描述，不走专用组件
 *
 * `topos-plugin-surface` D1 的纪律：**默认层是数据，不是代码**。这里交出去的是一份
 * `ExtensionDisplay`——界面认不认识 `@topos/plugin-image-generation` 都画得出来。
 *
 * **卡上没有那张图本身**，这是闭集 schema 的直接后果（四种块：正文 / 键值表 / 小标签 /
 * 条目列表，没有图片一档）。为了塞下一张图去放宽那个闭集是**明确禁止**的：多一种块
 * 就要在渲染器里多一个分支，而"能画任意图片"还要连带回答字节从哪来、多大、谁付流量。
 * 今天给的是**一张指向它的卡**：落点、格式、大小、画的是什么。
 *
 * ## 归属与落盘（用户裁决 2026-10-30）
 *
 * 事件类型按 `topos-unified-plugin-boundary` §15 走 `plugin.<pluginKey>.image`：平台只从
 * 类型里解析归属，解析不出就把卡当成来路不明的展示行，留在完成摘要之外。卡同时写成一条
 * 会话扩展事件，封存描述符、`modelProjection: none`（不进模型），重开会话由日志回放还原。
 *
 * ## 失败一律不发
 *
 * 发事件的判据是**字节真的落盘了**，不是"这次调用走到了这一步"。屏幕上出现一张
 * 「已生成 out/cat.png」而那个文件根本不存在，比没有卡糟得多——用户会照着它去点。
 */
import { extensionDisplayEvent, type ExtensionDisplay } from '@topos/core/extension';
import type { AgentEvent, SessionEvent } from '@topos/core';
import { pluginKeyOf } from '@topos/plugin-node-api';

import { IMAGE_GENERATION_PLUGIN_ID } from './types.js';

/** 事件名。线上类型是 `plugin.<pluginKey>.<它>`。 */
export const IMAGE_GENERATED_EVENT = 'image';

/** 实时帧与会话事件同一个插件命名空间：`plugin.<pluginKey>`。 */
const IMAGE_EVENT_OWNER = `plugin.${pluginKeyOf(IMAGE_GENERATION_PLUGIN_ID)}`;

/**
 * 生成的那张图在线上的事件类型。
 *
 * **算出来而不是抄一个字面量**：`extensionEventType` 那道撞名闸（插件名 + 事件名
 * 恰好拼成核心事件类型时抛）只有真的经过它才生效。
 */
export const IMAGE_GENERATED_EVENT_TYPE = extensionDisplayEvent({
  pluginId: IMAGE_EVENT_OWNER,
  name: IMAGE_GENERATED_EVENT,
  display: { title: '' },
}).unknownType;

/** 一张画完并且**已经落盘**的图。 */
export interface GeneratedImage {
  /** 真正写下去的那个路径（扩展名已按实际字节校正）。 */
  readonly at: string;
  readonly mediaType: string;
  readonly byteLength: number;
  /** 模型给的那段描述，原样。 */
  readonly prompt: string;
}

/** 卡上那份呈现描述。抽出来是为了让用例断言得到它，而不必先跑一次工具。 */
export function imageDisplayOf(image: GeneratedImage, key?: string): ExtensionDisplay {
  return {
    title: `已生成 ${image.at}`,
    /*
     * 键让实时帧与回放出来的那一张是**同一张**：同 (owner, key) 后到者整张替换先到者。
     * 每张图各一个键，同一路径重画两次是两张卡，不互相顶掉。
     */
    ...(key === undefined ? {} : { key }),
    /*
     * 图标与色调**照抄 `image_generate` 那张工具卡的身份**（`agent-identity.ts` 里
     * 是 `image` + `violet`）。同一件事在同一屏上出现两次却是两个颜色，色调就从索引
     * 变成了噪音——那正是那张表开篇写着的纪律。
     */
    icon: 'image',
    tone: 'violet',
    tag: '画图',
    state: '已写入',
    blocks: [
      {
        kind: 'fields',
        fields: [
          { key: '落点', value: image.at },
          { key: '格式', value: image.mediaType },
          { key: '大小', value: `${String(image.byteLength)} 字节` },
        ],
      },
      /*
       * **整段提示词进正文块**，不塞进抬头的那行小字：小字有 120 字上限，而一段
       * 能画出想要的东西的描述通常远不止（工具说明自己就在教模型"写得越具体越可控"）。
       * 被截掉的正是最有信息量的那一半。
       */
      { kind: 'text', text: image.prompt, format: 'plain' },
    ],
  };
}

/**
 * 造那条事件。
 *
 * `message` 是**读不出呈现描述时的那一行**：命令行今天对扩展事件是静默丢弃的，
 * 而更老的界面根本没有 `PresentationCard`。给了它，降级是一行说得出话的提示；
 * 不给，降级就是摆出事件类型这个内部标识。
 */
export function imageGeneratedEvent(image: GeneratedImage, key?: string): AgentEvent {
  return extensionDisplayEvent({
    pluginId: IMAGE_EVENT_OWNER,
    name: IMAGE_GENERATED_EVENT,
    display: imageDisplayOf(image, key),
    message: `已生成并写入 ${image.at}（${image.mediaType}）。`,
  });
}

/**
 * 同一张卡的会话事件：封存描述符，回放只读它、不查询在线插件；`modelProjection: none`——
 * 模型从工具返回值里已经知道这张图，这张卡只给人看。
 */
export function imageGeneratedSessionEvent(image: GeneratedImage, key?: string): SessionEvent {
  return {
    type: 'extension',
    extType: IMAGE_GENERATED_EVENT_TYPE,
    payload: { at: image.at, mediaType: image.mediaType, byteLength: image.byteLength },
    modelProjection: { version: 1, kind: 'none' },
    uiPresentation: { version: 1, kind: 'descriptor', descriptor: imageDisplayOf(image, key) },
  };
}
