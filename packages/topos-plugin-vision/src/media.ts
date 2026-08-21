/**
 * 图片格式的**认定**与扩展名的换算。全是纯函数，不碰盘、不出网。
 *
 * ## 为什么按文件头认，不按扩展名认
 *
 * 扩展名会骗人，而这里骗人的代价很具体：媒体类型要拼进 data URL 发给端点
 * （`data:image/png;base64,...`）。把一个 JPEG 标成 `image/png` 发出去，端点要么拒，
 * 要么按 PNG 解出一张花屏——而后者不报错。用户上传的 `.txt` 里装着 PNG 是常态，
 * 截图工具存出来的 `.png` 实际是 WebP 也是常态。
 *
 * ## 反过来那一半：生成的图落盘时，扩展名跟着**实际内容**走
 *
 * 端点回什么格式由端点定（同一个 `gpt-image-1` 在不同参数下回 PNG 或 WebP）。模型说
 * 「写到 `out/cat.png`」而端点回了 WebP 时，照它说的写下去，盘上就有一个**名字在撒谎**
 * 的文件——此后任何按扩展名分派的东西（浏览器、图片库、下一次 `image_describe`）都会
 * 踩它，且没有任何一处会报错。这与「`Read` 吐乱码」是同一类事故。
 *
 * 所以 `retargetExtension` 把扩展名换成真实格式的那一个，**并且要求调用方把这件事说给
 * 模型听**（`generate.ts` 里那句输出）。静默改名和静默写错一样坏：模型下一步会去读
 * 它以为写出来的那个路径。
 */

/**
 * **签名表住在 core**（`composition/image-media.ts`），本包从那里转出去。
 *
 * 它有两个方向的消费者：本包认「用户递进来的这张图是什么」，而 core 的生图端口认
 * 「端点回来的字节是什么」。**同一张表**——各写一份的下场是本仓反复吃亏的那一种：
 * 同一件事两份实现然后漂移，而漂移只在某一种具体格式上现形。
 */
export { SUPPORTED_IMAGE_LABEL, imageMediaTypeOf as mediaTypeOf } from '@topos/core';

/** 媒体类型 → 落盘用的扩展名（**含点**）。只覆盖签名表认得的那几种。 */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/webp': '.webp',
};

/**
 * 发出去的图最大多少字节。
 *
 * 端点对请求体有上限，而 base64 还要再涨三分之一。**在本端先拦**而不是让端点去拒：
 * 那次拒绝要花几十秒才回来，而结论与这里一模一样——中间白白烧掉一次外发和用户的时间。
 */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** 人话形式的上限，拼进拒绝文案。 */
export const MAX_IMAGE_MIB = MAX_IMAGE_BYTES / (1024 * 1024);

/** 这个媒体类型该用哪个扩展名。不认识即 `undefined`。 */
export function extensionOf(mediaType: string): string | undefined {
  return EXTENSIONS[mediaType];
}

/**
 * 把一个路径的扩展名换成 `mediaType` 对应的那个。
 *
 * 已经一致（或那个类型不认识）就**原样返回**——调用方据「返回的是不是同一个字符串」
 * 判断要不要把改名这件事说给模型听。
 *
 * 只动最后一个点之后的部分，且只在那个点位于最后一段路径里时动：`out/v1.2/cat` 这种
 * 没有扩展名的路径会被「补」上，而不是把 `2/cat` 当成扩展名切掉。
 */
export function retargetExtension(at: string, mediaType: string): string {
  const wanted = extensionOf(mediaType);
  if (wanted === undefined) {
    return at;
  }
  const lastSlash = Math.max(at.lastIndexOf('/'), at.lastIndexOf('\\'));
  const dot = at.lastIndexOf('.');
  if (dot <= lastSlash + 1) {
    // 最后一段没有扩展名（或以点开头，那是隐藏文件不是扩展名）——补一个。
    return `${at}${wanted}`;
  }
  const current = at.slice(dot).toLowerCase();
  if (current === wanted || (wanted === '.jpg' && current === '.jpeg')) {
    return at;
  }
  return `${at.slice(0, dot)}${wanted}`;
}
