import { guardWorkspacePath, messageOf } from './guard.js';
import type { VisionSeam } from './ports.js';
import {
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

/**
 * `image_describe`：把工作区里的一张图交给用户配置的视觉模型。
 *
 * **不给接缝就不装这个工具**（装配点的判断）：装上等于给模型一条"问了必然失败"的路，
 * 而它会反复重试直到把步数耗光。
 *
 * 媒体类型由**内容**定，不由扩展名定：用户上传的文件名是他自己起的，`.txt` 里装着
 * PNG 是常态，而端点认的是内容。
 */
export const IMAGE_DESCRIBE_TOOL_NAME = 'image_describe';

/**
 * 发出去的图最大多少字节。
 *
 * 端点对请求体有上限（多数在 20 MB 上下），而 base64 还要再涨三分之一。超了就当场拒——
 * 那次拒绝要花几十秒才从端点回来，而它的结论与这里一模一样。
 */
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

const SCHEMA: ToolInputSchema = {
  properties: {
    path: { description: '工作区内的图片路径。用户上传的东西在 uploads/ 下。', type: 'string' },
    question: {
      description: '这次具体想知道什么（例如"图里的报错是什么"）。不给就是让它描述整张图。',
      type: 'string',
    },
  },
  required: ['path'],
  type: 'object',
};

/**
 * 各家图片格式的**文件头指纹**：偏移 + 那几个字节。
 *
 * 写成表而不是一串 `if`：加一种格式是往表里添一行，而不是再长一个分支——后者迟早
 * 把这个函数的圈复杂度顶穿（实测：五种格式就到 22 了）。
 */
const IMAGE_SIGNATURES: readonly {
  readonly mediaType: string;
  readonly at: number;
  readonly bytes: readonly number[];
}[] = [
  { mediaType: 'image/png', at: 0, bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mediaType: 'image/jpeg', at: 0, bytes: [0xff, 0xd8, 0xff] },
  { mediaType: 'image/gif', at: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { mediaType: 'image/bmp', at: 0, bytes: [0x42, 0x4d] },
  // WebP 是 RIFF 容器：头四字节只说"这是 RIFF"，第 8 起那四个才说是不是 WebP。
  { mediaType: 'image/webp', at: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
];

/** 按文件头认图片格式。认不出就不是我们能发出去的东西。 */
export function imageMediaTypeOf(bytes: Uint8Array): string | undefined {
  return IMAGE_SIGNATURES.find((signature) =>
    signature.bytes.every((byte, index) => bytes[signature.at + index] === byte),
  )?.mediaType;
}

export interface ImageDescribeToolOptions {
  readonly vision: VisionSeam;
  readonly maxBytes?: number | undefined;
}

export function createImageDescribeTool(options: ImageDescribeToolOptions): Tool {
  const limit = options.maxBytes ?? DEFAULT_MAX_BYTES;
  return {
    description:
      '让视觉模型看一张工作区里的图片，回一段文字。用户上传的截图、照片、图表用它——' +
      '**这是模型自己看不到图片时唯一的路**。回来的是另一个模型的描述，不是像素级事实：' +
      '它会看错、会漏细节，据它下判断前先想清楚代价。',
    inputSchema: SCHEMA,
    name: IMAGE_DESCRIBE_TOOL_NAME,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const guarded = guardWorkspacePath(context, fieldOf(input, 'path'));
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      let bytes: Uint8Array;
      try {
        bytes = await context.fs.readBytes(guarded.path);
      } catch (error) {
        return toolFailure('read-failed', `读取失败：${messageOf(error)}`);
      }
      const mediaType = imageMediaTypeOf(bytes);
      if (mediaType === undefined) {
        return toolFailure(
          'invalid-input',
          `${guarded.path} 不是能识别的图片格式（认得 PNG / JPEG / GIF / BMP / WebP）。`,
        );
      }
      if (bytes.byteLength > limit) {
        return toolFailure(
          'invalid-input',
          `这张图 ${String(bytes.byteLength)} 字节，超过上限 ${String(limit)} 字节，没有发出去。` +
            '先把它缩小再试。',
        );
      }
      const question = stringField(input, 'question');
      try {
        const text = await options.vision.describe({
          bytes,
          mediaType,
          ...(question === undefined || question === '' ? {} : { question }),
        });
        // 读过即登记：模型据此描述去改文件时，"先读后写"那条闸门应当认账。
        context.ledger.markRead(guarded.path);
        return { ok: true, output: text };
      } catch (error) {
        return toolFailure('read-failed', `视觉模型没能看这张图：${messageOf(error)}`);
      }
    },
  };
}
