/**
 * 图片格式的**认定**。全是纯函数，不碰盘、不出网。
 *
 * ## 为什么按文件头认，不按扩展名认
 *
 * 扩展名会骗人，而这里骗人的代价很具体：媒体类型要拼进 data URL 发给端点
 * （`data:image/png;base64,...`）。把一个 JPEG 标成 `image/png` 发出去，端点要么拒，
 * 要么按 PNG 解出一张花屏——而后者不报错。用户上传的 `.txt` 里装着 PNG 是常态，
 * 截图工具存出来的 `.png` 实际是 WebP 也是常态。
 *
 * **反过来那一半（生成的图落盘时按实际格式校正扩展名）不在这个包里**，它跟着
 * `image_generate` 去了 `@topos/plugin-image-generation`——两个包各自只留自己用得上的
 * 闭合实现，卸掉任何一块都不要求改 core 或另一块。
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

/** 认得的格式清单，供拒绝信息给出可执行的修正方向。 */
export const SUPPORTED_IMAGE_LABEL = 'PNG / JPEG / GIF / BMP / WebP';

/** 按文件头认媒体类型；认不出来即 `undefined`，不按扩展名猜。 */
export function mediaTypeOf(bytes: Uint8Array): string | undefined {
  return SIGNATURES.find((one) => one.bytes.every((byte, index) => bytes[one.at + index] === byte))
    ?.mediaType;
}

/**
 * 发出去的图最大多少字节。
 *
 * 端点对请求体有上限，而 base64 还要再涨三分之一。**在本端先拦**而不是让端点去拒：
 * 那次拒绝要花几十秒才回来，而结论与这里一模一样——中间白白烧掉一次外发和用户的时间。
 */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** 人话形式的上限，拼进拒绝文案。 */
export const MAX_IMAGE_MIB = MAX_IMAGE_BYTES / (1024 * 1024);
