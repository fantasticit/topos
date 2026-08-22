/**
 * 落盘时**扩展名跟着实际内容走**的那一半换算。全是纯函数，不碰盘、不出网。
 *
 * 端点回什么格式由端点定（同一个 `gpt-image-1` 在不同参数下回 PNG 或 WebP）。模型说
 * 「写到 `out/cat.png`」而端点回了 WebP 时，照它说的写下去，盘上就有一个**名字在撒谎**
 * 的文件——此后任何按扩展名分派的东西（浏览器、图片库、下一次 `image_describe`）都会
 * 踩它，且没有任何一处会报错。这与「`Read` 吐乱码」是同一类事故。
 *
 * 所以 `retargetExtension` 把扩展名换成真实格式的那一个，**并且要求调用方把这件事说给
 * 模型听**（`generate.ts` 里那句输出）。静默改名和静默写错一样坏：模型下一步会去读
 * 它以为写出来的那个路径。
 *
 * **反过来那一半（认用户递进来的这张图是什么）不在这个包里**，它跟着 `image_describe`
 * 去了 `@topos/plugin-image-understanding`——两个包各自只留自己用得上的那一半，
 * 共用的只有下面那张从 core 转出来的签名表。
 */

/**
 * **签名表住在 core**（`composition/image-media.ts`），本包从那里转出去。
 *
 * 它有三个方向的消费者：本包认「端点回来的字节是什么」，理解那个包认「用户递进来的
 * 这张图是什么」，core 的生图外发也认同一件事。**同一张表**——各写一份的下场是本仓反复
 * 吃亏的那一种：同一件事多份实现然后漂移，而漂移只在某一种具体格式上现形。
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
