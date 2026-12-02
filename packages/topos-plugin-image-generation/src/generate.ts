/**
 * `image_generate`：让模型生成一张图，落回工作区。
 *
 * ## 它为什么是**写入类**工具，而不是「识图的另一半」
 *
 * `image_describe` 只读，`image_generate` 往盘上写字节。**这也是两者分成两个包的理由
 * 之一**：把「只读的外发」和「会写盘的外发」摆在同一个开关后面，等于把两种风险合成一格。
 * 写入类工具在本仓有一套既定的过闸顺序，这里一步不省：
 *
 *  1. **入参校验**（最便宜，先答）；
 *  2. **`guardWriteMode`**——「这次运行允不允许写」。它是**运行的属性**，与路径无关，
 *     因此排在所有路径判定之前：先答它，模型才不会以为换个路径就成。
 *     曾经有过的事故形态是 `Write` 在 `read-only` 下返回 `ok: true` 且盘上真落了字节；
 *     一个新的写入类工具漏掉这一闸，就是把那次事故原样再犯一遍。
 *  3. **`guardWritePath`**——「写哪儿」。**排在外发之前**：路径越界这件事本端就
 *     判得出来，先发一次图再来说「其实不能写这儿」，白烧一次外发和几十秒。
 *  4. 外发 → 按**实际回来的格式**校正扩展名 → **再过一次路径闸** → 写。
 *
 * ## 落点由模型给，但格式由字节说了算
 *
 * 模型说「写到 `out/cat.png`」而端点回了 WebP 时，照它说的写下去，盘上就有一个名字在
 * 撒谎的文件。所以扩展名换成真实格式的那一个，**并且把这件事写进返回给模型的那句话**
 * ——静默改名和静默写错一样坏：模型下一步会去读它以为写出来的那个路径。
 */
import type {
  AgentEvent,
  AgentEventSink,
  SessionEvent,
  Tool,
  ToolContext,
  ToolInputSchema,
  ToolResult,
} from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import { guardWriteMode, guardWritePath } from '@topos/core/tool-guard';

import {
  ImageLibraryUnavailableError,
  type ImageDelivery,
  type LandedImageFile,
} from './delivery.js';
import {
  imageDeliveredSessionEvent,
  imageGeneratedEvent,
  imageGeneratedSessionEvent,
  type GeneratedImage,
} from './events.js';
import { retargetExtension } from './media.js';
import type { ImageBytes, ImageGenerateInput, ImageGenerationPort } from './types.js';

const NAME = 'image_generate';

const DESCRIPTION =
  '按描述生成一张图片，写到工作区内指定的路径，返回最终路径。' +
  '用户要插图、配图、占位图时用它。' +
  '需要准确的图（图表、架构图、流程图）用代码画（Mermaid、SVG、绘图库），不用它。' +
  '描述写清主体、构图、风格、配色；一次没画对就改细描述，不原样重试。';

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    prompt: {
      type: 'string',
      description: '要画什么。这段话会原样发给生图模型。',
    },
    path: {
      type: 'string',
      description: '写到工作区内的哪个路径。扩展名会按实际格式校正，以返回值里的路径为准。',
    },
    size: {
      type: 'string',
      description: '期望尺寸，形如 1024x1024。合法值取决于所配模型；不确定就不给。',
    },
  },
  required: ['prompt', 'path'],
};

export type { LandedImageFile } from './delivery.js';

/** 图交不进资料库（不是缺席）时那条告示的码。结构化，消费者据它分流，不必匹配文案。 */
export const IMAGE_DELIVERY_FAILED_CODE = 'topos.image-generation.delivery-failed';

/** 呈现写不进会话日志时那条告示的码。 */
export const IMAGE_RECORD_FAILED_CODE = 'topos.image-generation.record-failed';

/**
 * 落盘之后的三个出口，**各自缺省即各自不做**：命令行今天不给事件出口，而"没人看"必须与
 * "工具炸了"分得开。
 */
export interface GenerateOutlets {
  readonly signal?: AbortSignal | undefined;
  /** 产出它的那一轮。交付帧落盘时据它归轮，重开会话时帧回到这一轮。 */
  readonly runId?: string | undefined;
  /** 宿主可见事件的出口：结果卡的实时帧、资料库交回的发布帧都从这里上线。 */
  readonly emit?: AgentEventSink | undefined;
  /** 把结果卡写进会话日志（`run.session.log.append`），重开会话由它回放。 */
  readonly record?: ((event: SessionEvent) => Promise<unknown>) | undefined;
  /** 把字节交给资料库，换回带文件块的发布帧（`delivery.ts`）。 */
  readonly deliver?: ImageDelivery | undefined;
}

/** 造出 `image_generate`。**给了本包那份配置就有它，没给就整块不装**（`runtime.ts` 判）。 */
export function createGenerateTool(
  generate: ImageGenerationPort['generate'],
  outlets: GenerateOutlets = {},
): Tool {
  return {
    name: NAME,
    uiPresentation: { title: '生成图像', tone: 'violet', icon: 'image' },
    description: DESCRIPTION,
    inputSchema: SCHEMA,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const prompt = stringField(input, 'prompt');
      if (prompt === undefined || prompt.trim() === '') {
        return toolFailure('invalid-input', 'prompt 必须是非空字符串：要画的东西得说出来。');
      }
      const at = stringField(input, 'path');
      if (at === undefined || at.trim() === '') {
        return toolFailure('invalid-input', 'path 必须是非空字符串：这张图要落在哪得说出来。');
      }
      const denied = guardWriteMode(context.policy, NAME);
      if (denied !== undefined) {
        return denied;
      }
      const guarded = guardWritePath(context, at);
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      let image: ImageBytes;
      try {
        image = await generate(callOf(prompt, stringField(input, 'size')));
      } catch (error) {
        return endpointFailure(error);
      }
      return land(context, { at, prompt, image, outlets });
    },
  };
}

/** 一次落盘要用到的全部：写哪儿、画的是什么、字节、以及落盘之后交给谁。 */
interface Landing {
  readonly at: string;
  readonly prompt: string;
  readonly image: ImageBytes;
  readonly outlets: GenerateOutlets;
}

function callOf(prompt: string, size: string | undefined): ImageGenerateInput {
  return { prompt, ...(size === undefined ? {} : { size }) };
}

/**
 * 落盘。**扩展名校正之后要重新过一次路径闸**——换掉的是最后一段的扩展名，理论上仍在
 * 同一个目录里，但「理论上」不是判据：闸只有一处，就该每一个真正要写的路径都从它过。
 *
 * **那张卡在写成功之后才发，位置不许上移。** 判据是「字节真的落盘了」，不是「这次调用
 * 走到了这一步」：只读拒了、越界拒了、端点炸了、目录写不进——每一种都会让屏幕上出现一张
 * 「已生成 out/cat.png」而那个文件根本不存在，而用户会照着它去点。
 */
async function land(context: ToolContext, landing: Landing): Promise<ToolResult> {
  const { at, image } = landing;
  const finalAt = retargetExtension(at, image.mediaType);
  const guarded = guardWritePath(context, finalAt);
  if (guarded.kind === 'rejected') {
    return guarded.result;
  }
  try {
    landing.outlets.signal?.throwIfAborted();
    await context.fs.writeBytes(guarded.path, image.bytes);
  } catch (error) {
    return toolFailure(
      'write-failed',
      `图生成出来了，但写不进去：${messageOf(error)}。那张图没有留下来，重试前先确认这个目录写得进。`,
    );
  }
  /*
   * **卡上的落点是 `finalAt`，不是模型给的 `at`。** 扩展名按实际字节校正过了；
   * 照模型给的那个画，用户点过去会扑空——而那正是这张卡要消灭的那种体验。
   */
  const generated: GeneratedImage = {
    at: finalAt,
    mediaType: image.mediaType,
    byteLength: image.bytes.byteLength,
    prompt: landing.prompt,
  };
  await announce(landing.outlets, generated, {
    name: baseNameOf(finalAt),
    at: finalAt,
    path: guarded.path,
    mediaType: image.mediaType,
    content: image.bytes,
  });
  return { ok: true, output: landedText(at, finalAt, image) };
}

/** 落点的最后一段。落点是工作区相对路径，两种分隔符都认。 */
function baseNameOf(at: string): string {
  return at.split(/[\\/]/).filter(Boolean).at(-1) ?? at;
}

/**
 * 落盘之后的呈现：结果卡（实时 + 会话日志）与本轮产物（资料库帧，实时 + 会话日志）。
 * **都只是呈现**——写日志失败、资料库不可用，都不改变工具的结局：字节已经落盘，模型拿到的
 * 那句话照样成立。
 *
 * 但「不改变结局」不等于「不留痕迹」。失败按性质分两档：
 *  - **资料库缺席**（`ImageLibraryUnavailableError`，平台的两种对等调用拒绝）：明确降级，
 *    静默——没装就是没有产物行，这是可选依赖的本义；
 *  - **其余一切**（资料库拒收、会话日志写不进）：经事件出口留一条警告告示，带结构化码。
 *    契约断了、会话写不进的那天，用户看得到一句说得出下一步的话，排障有码可循。
 *
 * 事件出口自己抛错不在此列：那是宿主的缺陷，原样冒出去，不拿告示去盖它。
 */
async function announce(
  outlets: GenerateOutlets,
  generated: GeneratedImage,
  file: LandedImageFile,
): Promise<void> {
  const key = `image:${globalThis.crypto.randomUUID()}`;
  outlets.emit?.(imageGeneratedEvent(generated, key));
  await record(outlets, generated.at, imageGeneratedSessionEvent(generated, key));
  if (outlets.deliver === undefined) {
    return;
  }
  let frames: readonly AgentEvent[];
  try {
    frames = await outlets.deliver(file);
  } catch (error) {
    if (!(error instanceof ImageLibraryUnavailableError)) {
      warn(outlets, IMAGE_DELIVERY_FAILED_CODE, deliveryFailedMessage(generated.at, error));
    }
    return;
  }
  if (frames.length === 0) {
    return;
  }
  for (const frame of frames) {
    outlets.emit?.(frame);
  }
  await record(
    outlets,
    generated.at,
    imageDeliveredSessionEvent(generated.at, frames, outlets.runId),
  );
}

/** 写一条会话事件；写不进就留告示，不让工具失败。 */
async function record(outlets: GenerateOutlets, at: string, event: SessionEvent): Promise<void> {
  if (outlets.record === undefined) {
    return;
  }
  try {
    await outlets.record(event);
  } catch (error) {
    warn(outlets, IMAGE_RECORD_FAILED_CODE, recordFailedMessage(at, error));
  }
}

function warn(outlets: GenerateOutlets, code: string, message: string): void {
  outlets.emit?.({ type: 'notice', level: 'warn', code, message });
}

/** 发生了什么、为什么、下一步——`control/rules/user-facing-copy.md` 的三段式。 */
function deliveryFailedMessage(at: string, error: unknown): string {
  return (
    `图片已保存到 ${at}，但未能加入本轮产物：${messageOf(error)}。` +
    '可以直接在工作区中打开该文件；问题反复出现时，请把这条提示提供给管理员排查。'
  );
}

function recordFailedMessage(at: string, error: unknown): string {
  return (
    `图片已保存到 ${at}，但这条记录未能写入会话：${messageOf(error)}。` +
    '重新打开会话后将看不到它的结果卡片或产物条目，文件本身不受影响。'
  );
}

/**
 * 落盘之后说给模型听的那句话。
 *
 * **改过名要明说**：不说的话，模型下一步会去读它自己给的那个路径，而那里什么都没有。
 */
function landedText(at: string, finalAt: string, image: ImageBytes): string {
  const size = `${String(image.bytes.byteLength)} 字节，${image.mediaType}`;
  if (finalAt === at) {
    return `已生成并写入 ${finalAt}（${size}）。`;
  }
  return (
    `已生成并写入 ${finalAt}（${size}）。` +
    `扩展名已按实际格式从 ${at} 改为 ${finalAt}，后续请用这个路径。`
  );
}

/**
 * 端口抛出来的失败翻成一次工具拒绝。落码理由与 `@topos/plugin-image-understanding` 里
 * 那一处**完全相同**（`command-failed`，执行组）：这次外发真的发出去了，回来的结果不可用。
 * 两个包各写一份而不抽一个公共包，是因为给模型的那句话不一样——生图失败要说的是
 * 「换个描述可能有用」，看图失败要说的是「换路径没用」。共用一句就得写成两边都对的
 * 泛化措辞，而泛化措辞正是让模型原样重试的那种。
 *
 * **「让用户去哪」那一截是要被模型原样转述的，因此按面向用户的措辞写**
 * （`control/rules/user-facing-copy.md`），且**宿主无关**：这件工具命令行与桌面两端都装，
 * 指到某一端的页面，另一端的用户就被指去了一个不存在的地方。
 */
function endpointFailure(error: unknown): ToolResult {
  return toolFailure(
    'command-failed',
    `生图模型这次没给出图：${messageOf(error)}。` +
      '端点拒了内容的话，换一个更具体、更中性的描述；' +
      '是配置或额度的问题，就请用户检查为图像生成指定的模型档案及其额度，不要原样重试。',
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
