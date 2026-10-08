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
import type { AgentEventSink, Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import { guardWriteMode, guardWritePath } from '@topos/core/tool-guard';

import { imageGeneratedEvent } from './events.js';
import { retargetExtension } from './media.js';
import type { ImageBytes, ImageGenerateInput, ImageGenerationPort } from './types.js';

const NAME = 'image_generate';

const DESCRIPTION =
  '让另一个能画图的模型按你的描述生成一张图片，写到工作区里你指定的路径，返回它最终落在哪。' +
  '用户要一张插图、示意图、占位图时用它。' +
  '生成的是模型画出来的东西，不是事实：不要用它产出图表、示意架构或任何需要准确的图——' +
  '那些用代码画（Mermaid、SVG、绘图库），画出来的才对得上数据。' +
  '描述写得越具体（主体、构图、风格、配色）结果越可控；一次没画对就把描述改细，而不是原样重试。';

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    prompt: {
      type: 'string',
      description: '要画什么。写清主体、构图、风格；这段话会原样发给生图模型。',
    },
    path: {
      type: 'string',
      description:
        '写到工作区内的哪个路径。扩展名会按实际生成出来的格式校正，返回值里是最终路径——以那个为准。',
    },
    size: {
      type: 'string',
      description:
        '期望尺寸，形如 1024x1024。不给由端点自己决定。合法值取决于用户配的那个模型，不确定就别给。',
    },
  },
  required: ['prompt', 'path'],
};

/**
 * 造出 `image_generate`。**给了本包那份配置就有它，没给就整块不装**（`runtime.ts` 判）。
 *
 * `emit` 是宿主可见事件的出口，用来在转录里留下**画完那张图的卡**（`events.ts`）。
 * 缺省即不发：命令行今天就不给，而"没人看"必须与"工具炸了"分得开。
 */
export function createGenerateTool(
  generate: ImageGenerationPort['generate'],
  emit?: AgentEventSink | undefined,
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
      return land(context, { at, prompt, image, ...(emit === undefined ? {} : { emit }) });
    },
  };
}

/** 一次落盘要用到的全部：写哪儿、画的是什么、字节、以及那张卡发给谁。 */
interface Landing {
  readonly at: string;
  readonly prompt: string;
  readonly image: ImageBytes;
  readonly emit?: AgentEventSink | undefined;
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
  landing.emit?.(
    imageGeneratedEvent({
      at: finalAt,
      mediaType: image.mediaType,
      byteLength: image.bytes.byteLength,
      prompt: landing.prompt,
    }),
  );
  return { ok: true, output: landedText(at, finalAt, image) };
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
    `注意路径与你给的 ${at} 不同：生成出来的是 ${image.mediaType}，扩展名按实际格式校正了——` +
    '照原样写下去，盘上就会有一个名字与内容对不上的文件。后续引用请用前面那个路径。'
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
 * （`rules/user-facing-copy.md`）：位置逐级写全。从前写的是「插件 → 能力」——顶层
 * 导航那一格与它下面的页签同名（都叫「插件」），缩成一级会让用户在页签栏里找一个
 * 不存在的「能力」页签。
 */
function endpointFailure(error: unknown): ToolResult {
  return toolFailure(
    'command-failed',
    `生图模型这次没给出图：${messageOf(error)}。` +
      '端点拒了内容的话，换一个更具体、更中性的描述可能有用；' +
      '看起来是配置或额度的问题，就让用户打开「插件」页的「插件」页签，' +
      '在「内置插件」一组的「图像生成」中确认所选的模型档案，别原样重试。',
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
