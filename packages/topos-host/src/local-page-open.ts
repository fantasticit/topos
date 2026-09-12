/**
 * 接管一次本机网页的打开之后，**换给模型的那条结果**（`topos-preview-open-url` D3）。
 *
 * ## 判据不在这里
 *
 * 认出来这件事整个住在 `@topos/core/protocol` 的 `localPageOpen`——**界面也读那一个**
 * （它据此把那一行过程从一条裸命令改写成一句人话）。分成两处各写一遍的下场是两头
 * 迟早对不上，而对不上的形态是"那一行说已经在预览区打开了，而命令其实执行了、
 * 浏览器也弹出来了"。
 *
 * 本文件只剩宿主独有的那一件：**换给模型的那条结果**。
 */
/**
 * 换给模型的那条结果（D3）。
 *
 * **说事实**：网页已经在预览区里、用户看得见、不必再开一次。
 *
 * 不谎称系统浏览器开了，也不报错——**报错会让模型换条路再开一遍**（再 `curl` 一次、
 * 换个命令再试），而那正是这次接管要消掉的行为。地址原样带上：模型下一句要提到它时，
 * 说的是用户屏幕上真实存在的那一个。
 */
import { openedInPreviewText } from '@topos/core/protocol';

export function openedInPreviewResult(url: string): {
  readonly ok: true;
  readonly output: string;
  readonly exitCode: 0;
} {
  return {
    ok: true,
    output: openedInPreviewText(url),
    exitCode: 0,
  };
}
