/**
 * 图片格式的**认定**：按文件头认，不按扩展名、也不按端点自报的 `mime` 认。纯函数。
 *
 * ## 为什么这张表住在 core
 *
 * 它有**两个消费者**，而且是同一件事的两个方向：
 *
 *  - `image-gen-port.ts`：生图端点回来的字节是什么格式。同一个 `gpt-image-1` 在不同参数下
 *    回 PNG 或 WebP，而它自报的 `mime` 与实际字节对不上是常态；照它说的写下去，盘上
 *    就有一个**名字在撒谎**的文件，此后任何按扩展名分派的东西都会踩它，且没有一处报错。
 *  - `@topos/plugin-image-understanding` 的 `media.ts`：用户递给 `image_describe` 的那张图是什么格式。
 *    媒体类型要拼进 data URL 发出去（`data:image/png;base64,...`），标错的结果是端点
 *    要么拒、要么按 PNG 解出一张花屏——而后者不报错。
 *
 * 两处各写一份签名表的下场是本仓反复吃亏的那一种：**同一件事两份实现然后漂移**，
 * 而漂移只在某一种具体格式上现形。表在这里，插件那份从这里转出去。
 */

/**
 * 认得的格式。**顺序即匹配顺序**，而 WebP 那一条必须排在能被前缀吃掉的那些之后
 * ——它的特征字节在偏移 8，前 4 个字节是 `RIFF`，与任何一条都不冲突，
 * 但把 `at` 不为 0 的条目混在前面读起来像是能短路匹配，实际不能。
 */
const SIGNATURES: readonly {
  readonly mediaType: string;
  readonly at: number;
  readonly bytes: readonly number[];
}[] = [
  { mediaType: 'image/png', at: 0, bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mediaType: 'image/jpeg', at: 0, bytes: [0xff, 0xd8, 0xff] },
  { mediaType: 'image/gif', at: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { mediaType: 'image/bmp', at: 0, bytes: [0x42, 0x4d] },
  { mediaType: 'image/webp', at: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
];

/** 认得的格式清单，拼进拒绝文案——据它才知道该换成什么，而不是原样重试。 */
export const SUPPORTED_IMAGE_LABEL = 'PNG / JPEG / GIF / BMP / WebP';

/**
 * 按文件头认媒体类型。认不出来即 `undefined`——**不猜**。
 *
 * 猜错的后果在两个方向上都很具体：往外发是把一坨非图片字节 base64 之后发出去，
 * 端点那边的报错与「这张图有问题」长得完全不一样；往盘上写是一个内容与名字对不上的
 * 文件，而模型下一步会去读它。
 */
export function imageMediaTypeOf(bytes: Uint8Array): string | undefined {
  return SIGNATURES.find((one) => one.bytes.every((b, i) => bytes[one.at + i] === b))?.mediaType;
}
