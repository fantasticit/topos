/**
 * `Read` 读到图片、且主模型接受图像输入时的那条路：字节进对象库，结果带一份
 * `modelVisible` 附件，由 `tool.result` 的投影送进下一次模型请求。
 *
 * **按文件头认格式，不按扩展名**：媒体类型要拼进 data URL，标错了端点要么拒、要么
 * 解出花屏而不报错。只认 OpenAI 兼容端点普遍收的四种；BMP 一类不在其列，照旧按
 * 二进制失败，模型可以改走识图工具。
 *
 * 这张表只回答「主模型请求里能不能内联这份字节」。主模型的输入模态是本层的事实
 * （`AgentConfig.modelInputModalities`），判断它收不收得下也只能在这里；别处为别的端点
 * 认格式的表回答的是另一个问题，不与它共用（裁决见 `topos-read-image-block` design §1.4）。
 *
 * 结果文字只说读到了什么、多大——图像本身随后由请求装配跟上
 * （`model/openai/request.ts`），这里不拼任何描述。
 */
import { toolFailure, type ToolContext, type ToolResult } from './types.js';

const SIGNATURES: readonly {
  readonly mediaType: string;
  readonly at: number;
  readonly bytes: readonly number[];
}[] = [
  { mediaType: 'image/png', at: 0, bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mediaType: 'image/jpeg', at: 0, bytes: [0xff, 0xd8, 0xff] },
  { mediaType: 'image/gif', at: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { mediaType: 'image/webp', at: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
];

/**
 * 一张图随请求发出的字节上限。
 *
 * 图像每一轮都随历史重发，base64 还要再涨三分之一；主流端点对单张图的上限在
 * 5–20 MB 之间，取最紧的那一档，超了在本端先拒，而不是让整次请求被端点打回。
 */
export const MAX_READ_IMAGE_BYTES = 5 * 1024 * 1024;

/** 按文件头认图像媒体类型；不是这四种之一即 `undefined`。 */
export function modelImageTypeOf(bytes: Uint8Array): string | undefined {
  return SIGNATURES.find((one) => one.bytes.every((byte, index) => bytes[one.at + index] === byte))
    ?.mediaType;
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
    output: `${filePath}：${mediaType}，${size} 字节，图像附在本条结果之后。`,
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
