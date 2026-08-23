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
 * 那一半，共用的只有下面那张从 core 转出来的签名表。
 */

/**
 * **签名表住在 core**（`composition/image-media.ts`），本包从那里转出去。
 *
 * 它有三个方向的消费者：本包认「用户递进来的这张图是什么」，生成那个包认「端点回来的
 * 字节是什么」，core 的生图外发也认同一件事。**同一张表**——各写一份的下场是本仓反复
 * 吃亏的那一种：同一件事多份实现然后漂移，而漂移只在某一种具体格式上现形。
 */
export { SUPPORTED_IMAGE_LABEL, imageMediaTypeOf as mediaTypeOf } from '@topos/core';

/**
 * 发出去的图最大多少字节。
 *
 * 端点对请求体有上限，而 base64 还要再涨三分之一。**在本端先拦**而不是让端点去拒：
 * 那次拒绝要花几十秒才回来，而结论与这里一模一样——中间白白烧掉一次外发和用户的时间。
 */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** 人话形式的上限，拼进拒绝文案。 */
export const MAX_IMAGE_MIB = MAX_IMAGE_BYTES / (1024 * 1024);
