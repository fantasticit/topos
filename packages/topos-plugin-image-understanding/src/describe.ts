/**
 * `image_describe`：把工作区里的一张图交给用户指派的那个模型，回一段文字。
 *
 * 它此前是 `packages/topos-host/plugins/vision/index.mjs` 里的一个子进程工具。搬进程内
 * 之后有三处**实质**变化，不是搬家：
 *
 *  1. **边界判定不再自己写一份。** 那边是 `path.resolve` + `startsWith(root + sep)`；
 *     这里走 `guardConfinedReadPath`——全仓唯一那一处判定。判两遍必然漂移出两套结论，
 *     而这一处漂移的方向是「插件比工具面松」。
 *
 *     **走的是「按模式设闸」那一支，不是不设防的 `guardReadPath`**：读那一层三档不设防
 *     的三条理由都建立在「`Bash` 那条路本来就读得到」上，而那句话讲的是**模型看不看得到
 *     这些字节**，一个字都不覆盖**这些字节会不会被送到别处去**。本工具是外发。
 *  2. **只读模式管得住它了吗——管不着，因为它不写。** 本工具只读，因此**不过**
 *     `guardWriteMode`：只读运行下让模型看一眼图是合理的，拒了才奇怪。
 *  3. **凭据不再穿进程边界**（见 `types.ts` 头部）。
 *
 * 读进来的字节**不进 `ledger`**：登记册的语义是「这次运行已经知道这个文件的内容」，
 * 供 `Write` / `Edit` 的先读后写判据用。一张图被另一个模型看过一眼，不等于本模型
 * 知道它的字节——登记它等于凭空放开一次覆盖写。
 */
import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import { guardConfinedReadPath } from '@topos/core/tool-guard';

import { MAX_IMAGE_BYTES, MAX_IMAGE_MIB, SUPPORTED_IMAGE_LABEL, mediaTypeOf } from './media.js';
import type { ImageDescribeInput, ImageUnderstandingPort } from './types.js';

const NAME = 'image_describe';

const DESCRIPTION =
  '让另一个能看图的模型看一张图，回一段文字。用户上传的截图、照片、图表用它——这是你自己看不到图片时唯一的路。' +
  '**这张图的字节会离开这台机器**，发到用户为图像理解指派的那个端点。受限沙箱档下只看得了工作区里的图；' +
  '完全访问档不设这条边界，但那一档下更要只取用户点名的那张——不要自己去翻他的机器找图发出去。' +
  '回来的是另一个模型的描述，不是像素级事实：它会看错、会漏细节，据它下判断前先想清楚代价。' +
  '要看的东西很具体时把问题写进 question，泛泛描述一整张图很容易把你要的那一处漏掉。';

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    path: {
      type: 'string',
      description:
        '图片路径。用户上传的东西在工作区的 uploads/ 下。受限档下工作区之外的路径会被拒；' +
        '完全访问档下读得到，但那张图会被发到外部端点，所以只在用户点名时才去取。',
    },
    question: {
      type: 'string',
      description: '这次具体想知道什么（例如「图里的报错原文是什么」）。不给就是让它描述整张图。',
    },
  },
  required: ['path'],
};

/**
 * 端口抛出来的失败翻成一次工具拒绝。
 *
 * **落在 `command-failed`（执行组）**：这次外发真的发出去了，回来的结果不可用。
 * core 的码表里没有「外部服务失败」这一档，加一个是一次 core 改动（见
 * `openspec/changes/topos-plugin-vision/tasks.md`）。在那之前**不拿 `read-failed` 冒充**
 * ——那个码会让模型以为是这张图读不出来，转头去换一个路径重试，而端点 401 换多少个
 * 路径都是 401。
 *
 * **句子后半截是让模型转述给用户的，因此按面向用户的措辞写**
 * （`rules/user-facing-copy.md`）：位置逐级写全，且每一级都是屏幕上真有的那个词。
 * 从前写的是「插件 → 能力」——顶层导航那一格与它下面的页签同名（都叫「插件」），
 * 缩成一级会让用户在页签栏里找一个不存在的「能力」页签。
 */
function endpointFailure(error: unknown): ToolResult {
  const reason = error instanceof Error ? error.message : String(error);
  return toolFailure(
    'command-failed',
    `图像理解模型这次没给出结果：${reason}。这是端点那一侧的事，换一个路径重试没有用；` +
      '要么让用户打开「插件」页的「插件」页签，在「内置插件」一组的「图像理解」中确认所选的模型档案，' +
      '要么改用别的办法拿到这张图里的信息。',
  );
}

/** 造出 `image_describe`。**给了本包那份配置就有它，没给就整块不装**（`runtime.ts` 判）。 */
export function createDescribeTool(describe: ImageUnderstandingPort['describe']): Tool {
  return {
    name: NAME,
    uiPresentation: { title: '理解图像', tone: 'rose', icon: 'image' },
    description: DESCRIPTION,
    inputSchema: SCHEMA,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const guarded = guardConfinedReadPath(context, stringField(input, 'path'));
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      let bytes: Uint8Array;
      try {
        bytes = await context.fs.readBytes(guarded.path);
      } catch (error) {
        return toolFailure(
          'read-failed',
          `读不了这个文件：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const rejected = rejectUnusable(bytes);
      if (rejected !== undefined) {
        return rejected;
      }
      const question = stringField(input, 'question');
      const call: ImageDescribeInput = {
        bytes,
        // `rejectUnusable` 已经确认认得出格式，这里不会是 undefined。
        mediaType: mediaTypeOf(bytes) ?? '',
        ...(question === undefined ? {} : { question }),
      };
      try {
        return { ok: true, output: await describe(call) };
      } catch (error) {
        return endpointFailure(error);
      }
    },
  };
}

/**
 * 发得出去吗。认不出格式、或者太大——两件事**分开报**：前者说「换一张图」，
 * 后者说「这张图本身没问题，只是发不动」，而模型对这两句的处置完全不同。
 */
function rejectUnusable(bytes: Uint8Array): ToolResult | undefined {
  if (mediaTypeOf(bytes) === undefined) {
    return toolFailure(
      'invalid-input',
      `这个文件不是能识别的图片格式（认得 ${SUPPORTED_IMAGE_LABEL}）。` +
        '扩展名不作数，这里按文件头认——一个名叫 .png 的文件里装着别的东西是常见情况。',
    );
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    return toolFailure(
      'invalid-input',
      `这张图 ${String(bytes.byteLength)} 字节，超过上限 ${String(MAX_IMAGE_MIB)} MiB，一个字节都没有发出去。` +
        '先把它缩小再来，或者换一张。',
    );
  }
  return undefined;
}
