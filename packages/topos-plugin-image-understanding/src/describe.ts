/**
 * `image_describe`：把工作区里的 1–6 张图交给用户指派的那个模型，一次请求回逐张的文字。
 *
 * 多张时原图按顺序作为多个分片放进同一次请求；合计超出预算才退回带序号的联系表
 * （`multi-image.ts`），回答按序号拆回（`numbering.ts`）。单张请求与从前逐字相同。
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
import {
  DEFAULT_MULTI_IMAGE_BUDGET_BYTES,
  numberedCall,
  numberedOutput,
  totalBytes,
} from './multi-image.js';
import type { ImageBytes, ImageDescribeInput, ImageUnderstandingPort } from './types.js';

const NAME = 'image_describe';

/** 一次最多几张。联系表 3×2 已是每格还认得出字的极限。 */
export const MAX_IMAGES_PER_CALL = 6;

const DESCRIPTION =
  `把 1–${String(MAX_IMAGES_PER_CALL)} 张图片交给图像理解模型，一次请求返回逐张的文字描述。` +
  '图片会发送到外部端点，只发送用户点名的图片。' +
  '结果可能有错漏。要查具体内容时写进 question。';

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    paths: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      maxItems: MAX_IMAGES_PER_CALL,
      description: '图片路径，按此顺序编号 1、2、3…；用户上传的文件在工作区 uploads/ 下。',
    },
    path: {
      type: 'string',
      description: '只看一张时可以只给它，等同 paths 只有一项。',
    },
    question: {
      type: 'string',
      description: '具体想知道什么（例如「图里的报错原文是什么」）。不给即描述整张图。',
    },
  },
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
 * （`control/rules/user-facing-copy.md`），且**宿主无关**：这件工具命令行与桌面两端都装，
 * 指到某一端的页面，另一端的用户就被指去了一个不存在的地方。
 */
function endpointFailure(error: unknown): ToolResult {
  const reason = error instanceof Error ? error.message : String(error);
  return toolFailure(
    'command-failed',
    `图像理解模型这次没给出结果：${reason}。换一个路径重试没有用；` +
      '请用户检查为图像理解指定的模型档案及其额度，或改用别的办法拿到这张图里的信息。',
  );
}

/** 入参里的路径表：`paths` 优先，没有就看 `path`。不合法即一次拒绝。 */
function pathsOf(input: unknown): readonly string[] | ToolResult {
  const raw = (input as { paths?: unknown } | null)?.paths;
  if (raw === undefined) {
    const single = stringField(input, 'path');
    return single === undefined
      ? toolFailure('invalid-input', `缺少 paths（1–${String(MAX_IMAGES_PER_CALL)} 个图片路径）。`)
      : [single];
  }
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    raw.length > MAX_IMAGES_PER_CALL ||
    raw.some((one) => typeof one !== 'string' || one.trim() === '')
  ) {
    return toolFailure(
      'invalid-input',
      `paths 必须是 1–${String(MAX_IMAGES_PER_CALL)} 个非空路径；更多的图分几次调用。`,
    );
  }
  return raw as string[];
}

/** 读一张、认格式、查大小。`label` 在多图时指明是第几张。 */
async function loadImage(
  requested: string,
  label: string,
  context: ToolContext,
): Promise<ImageBytes | ToolResult> {
  const guarded = guardConfinedReadPath(context, requested);
  if (guarded.kind === 'rejected') {
    return guarded.result;
  }
  let bytes: Uint8Array;
  try {
    bytes = await context.fs.readBytes(guarded.path);
  } catch (error) {
    return toolFailure(
      'read-failed',
      `${label}读不了：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const mediaType = mediaTypeOf(bytes);
  return rejectUnusable(bytes, mediaType, label) ?? { bytes, mediaType: mediaType ?? '' };
}

function isFailure(value: ImageBytes | ToolResult): value is ToolResult {
  return 'ok' in value;
}

/** 多图合计超出预算、又拼不出联系表时的拒绝。 */
function overBudget(images: readonly ImageBytes[], budgetBytes: number): ToolResult {
  return toolFailure(
    'invalid-input',
    `这几张图合计 ${String(totalBytes(images))} 字节，超过一次发送的上限 ` +
      `${String(Math.floor(budgetBytes / (1024 * 1024)))} MiB，也拼不成一张缩略联系表` +
      '（只有 PNG / JPEG 能拼）。一个字节都没有发出去；分几次调用，每次少放几张。',
  );
}

export interface DescribeToolOptions {
  /** 多图时原图分片的总字节预算，超出才退回联系表。缺省 20 MiB。 */
  readonly multiImageBudgetBytes?: number | undefined;
  readonly nativeImageInput?: boolean;
}

/** 造出 `image_describe`。**给了本包那份配置就有它，没给就整块不装**（`runtime.ts` 判）。 */
export function createDescribeTool(
  describe: ImageUnderstandingPort['describe'],
  options: DescribeToolOptions = {},
): Tool {
  const budget = options.multiImageBudgetBytes ?? DEFAULT_MULTI_IMAGE_BUDGET_BYTES;
  return {
    name: NAME,
    referencedInputModalities: ['image'],
    uiPresentation: { title: '理解图像', tone: 'rose', icon: 'image' },
    description:
      options.nativeImageInput === true
        ? `已随会话收到的图片可直接查看。读取工作区图片时优先使用 Read，格式或大小不支持，或 Read 不可用时才使用本工具。${
            DESCRIPTION
          }`
        : DESCRIPTION,
    inputSchema: SCHEMA,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const paths = pathsOf(input);
      if (!Array.isArray(paths)) {
        return paths as ToolResult;
      }
      const images: ImageBytes[] = [];
      for (const [index, one] of paths.entries()) {
        const label = paths.length === 1 ? '这张图' : `第 ${String(index + 1)} 张（${one}）`;
        const loaded = await loadImage(one, label, context);
        if (isFailure(loaded)) {
          return loaded;
        }
        images.push(loaded);
      }
      const question = stringField(input, 'question');
      const call: ImageDescribeInput | undefined =
        images.length === 1
          ? { images, ...(question === undefined ? {} : { question }) }
          : numberedCall(images, question, budget);
      if (call === undefined) {
        return overBudget(images, budget);
      }
      try {
        const answer = await describe(call);
        return { ok: true, output: images.length === 1 ? answer : numberedOutput(answer, paths) };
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
function rejectUnusable(
  bytes: Uint8Array,
  mediaType: string | undefined,
  label: string,
): ToolResult | undefined {
  if (mediaType === undefined) {
    return toolFailure(
      'invalid-input',
      `${label}不是能识别的图片格式（认得 ${SUPPORTED_IMAGE_LABEL}）。` +
        '扩展名不作数，这里按文件头认——一个名叫 .png 的文件里装着别的东西是常见情况。',
    );
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    return toolFailure(
      'invalid-input',
      `${label}有 ${String(bytes.byteLength)} 字节，超过上限 ${String(MAX_IMAGE_MIB)} MiB，一个字节都没有发出去。` +
        '先把它缩小再来，或者换一张。',
    );
  }
  return undefined;
}
