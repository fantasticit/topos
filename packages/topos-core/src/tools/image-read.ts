/**
 * `Read` 读到图片、且主模型接受图像输入时的那条路：字节进对象库，结果带一份
 * `modelVisible` 附件，由 `tool.result` 的投影送进下一次模型请求。
 *
 * **按文件头认格式，不按扩展名**：媒体类型要拼进 data URL，标错了端点要么拒、要么
 * 解出花屏而不报错。只认主流端点都收的三种（PNG / JPEG / WebP）；GIF、BMP 一类不在
 * 其列，照旧按二进制失败——GIF 有的端点只取首帧、有的直接拒，结果因端点而异。
 *
 * 这张表只回答「主模型请求里能不能内联这份字节」。主模型的输入模态是本层的事实
 * （`AgentConfig.modelInputModalities`），判断它收不收得下也只能在这里；别处为别的端点
 * 认格式的表回答的是另一个问题，不与它共用（裁决见 `topos-read-image-block` design §1.4）。
 *
 * 结果文字只说读到了什么、多大，**不说图在哪**：图是否随请求内联由循环按预算与对象
 * 存续现定（`loop/inline-media.ts`），这里写「附在后面」就可能成为一句假话。
 */
import { toolFailure, type ToolContext, type ToolResult } from './types.js';

/** 每种格式的文件头：`[偏移, 字节]` 若干段，全部吻合才算。 */
const SIGNATURES: readonly {
  readonly mediaType: string;
  readonly parts: readonly (readonly [number, readonly number[]])[];
}[] = [
  // PNG 验完整 8 字节签名（含 CRLF / EOF / LF 四字节），只验前四字节会把截断或被改过换行的文件放进来。
  { mediaType: 'image/png', parts: [[0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]]] },
  { mediaType: 'image/jpeg', parts: [[0, [0xff, 0xd8, 0xff]]] },
  // WebP 是 RIFF 容器：偏移 0 的 `RIFF` 与偏移 8 的 `WEBP` 都要在。
  {
    mediaType: 'image/webp',
    parts: [
      [0, [0x52, 0x49, 0x46, 0x46]],
      [8, [0x57, 0x45, 0x42, 0x50]],
    ],
  },
];

/**
 * 一张图随请求发出的字节上限。
 *
 * 主流端点对单张图的上限在 5–20 MB 之间，取最紧的那一档，超了在本端先拒，而不是让
 * 整次请求被端点打回。历史里所有图的总量另有预算（`loop/inline-media.ts`）。
 */
export const MAX_READ_IMAGE_BYTES = 5 * 1024 * 1024;

/** 按文件头认可内联进主模型请求的图像类型；不是这三种之一即 `undefined`。 */
export function modelImageTypeOf(bytes: Uint8Array): string | undefined {
  return SIGNATURES.find((one) =>
    one.parts.every(([at, expected]) =>
      expected.every((byte, index) => bytes[at + index] === byte),
    ),
  )?.mediaType;
}

/** 这份字节能不能作为 `mediaType` 内联进主模型请求：文件头吻合，且不超单张上限。 */
export function isInlinableImage(bytes: Uint8Array, mediaType: string | undefined): boolean {
  return bytes.byteLength <= MAX_READ_IMAGE_BYTES && modelImageTypeOf(bytes) === mediaType;
}

/** 把一张已认出格式的图交给模型：写对象库、挂附件。 */
export async function readImageResult(
  filePath: string,
  bytes: Uint8Array,
  mediaType: string,
  context: ToolContext,
): Promise<ToolResult> {
  const size = String(bytes.byteLength);
  if (bytes.byteLength > MAX_READ_IMAGE_BYTES) {
    return toolFailure(
      'read-failed',
      `${filePath} 是图片（${mediaType}，${size} 字节），超过随请求发送的上限 ` +
        `${String(MAX_READ_IMAGE_BYTES / (1024 * 1024))} MiB。先缩小它再读。`,
    );
  }
  const ref = await context.blobs.put(bytes);
  return {
    ok: true,
    output: `${filePath}：${mediaType} 图片，${size} 字节。`,
    attachments: [
      {
        locator: ref.locator,
        mediaType,
        bytes: bytes.byteLength,
        name: filePath,
        modelVisible: true,
      },
    ],
  };
}
