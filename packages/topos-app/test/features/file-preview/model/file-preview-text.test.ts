/**
 * **纯文本族只有一条路径**：`.txt` / `.log` / `.csv` / `.json` / `.yaml` …… 全部经过
 * 这一步从 base64 变成屏幕上的一段字，渲染细节的差别在它之后。
 *
 * 三件事在这里定死，因为它们各自都有一个「安静地坏掉」的形态：
 *
 *  - **上限**：这条路上整份文件是 base64 传过来的，解码是一个逐字节的 JS 循环。
 *    一份几百 MB 的 `.log` 会把 webview 卡死，而卡死不报错。
 *  - **编码**：`.txt` 不一定是 UTF-8。中文 Windows 上 `cmd` 重定向出来的是 GBK，
 *    Windows PowerShell 5.1 的 `>` 出来的是带 BOM 的 UTF-16LE。误判的结果是满屏
 *    替换字符，用户读到的就是「预览不支持」。
 *  - **空文件**：解出来只有空白时，Markdown 那条渲染路会把空围栏整个丢掉
 *    （`remarkDropEmptyCode`），屏幕上一个字都没有——与「打不开」长得一模一样。
 */
import { describe, expect, it } from 'vitest';

import {
  TEXT_PREVIEW_BYTE_LIMIT,
  base64ByteLengthOf,
  textPreviewOf,
} from '@topos/ui/shared/file-preview/model/file-preview-text.js';

/** 逐块拼字符串：几十万个参数一次摊进 `String.fromCharCode` 会爆调用栈。 */
function base64Of(bytes: readonly number[] | Uint8Array): string {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 4096) {
    binary += String.fromCharCode(...Array.prototype.slice.call(bytes, start, start + 4096));
  }
  return btoa(binary);
}

function utf8Base64Of(text: string): string {
  return base64Of(new TextEncoder().encode(text));
}

describe('base64 载荷有多少字节', () => {
  it('不解码就数得出来，补位字符不计入', () => {
    expect(base64ByteLengthOf('')).toBe(0);
    expect(base64ByteLengthOf(base64Of([1]))).toBe(1);
    expect(base64ByteLengthOf(base64Of([1, 2]))).toBe(2);
    expect(base64ByteLengthOf(base64Of([1, 2, 3]))).toBe(3);
    expect(base64ByteLengthOf(base64Of([1, 2, 3, 4]))).toBe(4);
  });
});

describe('文本预览', () => {
  it('UTF-8 正文原样解出，没有少任何字节', () => {
    const preview = textPreviewOf(utf8Base64Of('第一行\n第二行\n'));
    expect(preview).toEqual({ state: 'ready', text: '第一行\n第二行\n', omittedBytes: 0 });
  });

  it('UTF-8 BOM 不当成正文的一部分', () => {
    const preview = textPreviewOf(base64Of([0xef, 0xbb, 0xbf, 0x68, 0x69]));
    expect(preview).toEqual({ state: 'ready', text: 'hi', omittedBytes: 0 });
  });

  it('带 BOM 的 UTF-16 认得出来，不当成乱码', () => {
    // Windows PowerShell 5.1 的 `>` 重定向写出来的就是这一种。
    const little = textPreviewOf(base64Of([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]));
    expect(little).toEqual({ state: 'ready', text: 'hi', omittedBytes: 0 });
    const big = textPreviewOf(base64Of([0xfe, 0xff, 0x00, 0x68, 0x00, 0x69]));
    expect(big).toEqual({ state: 'ready', text: 'hi', omittedBytes: 0 });
  });

  it('解不出来的编码明确降级，不吐一屏替换字符', () => {
    // GBK 的「中文」：这四个字节在 UTF-8 里不是任何一个合法序列。
    expect(textPreviewOf(base64Of([0xbd, 0xd6, 0xce, 0xc4, 0x0a]))).toEqual({
      state: 'undecodable',
    });
  });

  it('空文件与只有空白的文件说得出自己是空的', () => {
    expect(textPreviewOf('')).toEqual({ state: 'empty' });
    expect(textPreviewOf(utf8Base64Of('  \n\n\t'))).toEqual({ state: 'empty' });
  });

  it('超过上限时只解前一段，并说得出少了多少字节', () => {
    const total = TEXT_PREVIEW_BYTE_LIMIT + 4096;
    const preview = textPreviewOf(base64Of(Array.from({ length: total }, () => 0x61)));
    expect(preview.state).toBe('ready');
    const ready = preview as { state: 'ready'; text: string; omittedBytes: number };
    expect(ready.text.length).toBeLessThanOrEqual(TEXT_PREVIEW_BYTE_LIMIT);
    expect(ready.text.length + ready.omittedBytes).toBe(total);
  });

  it('截断过的大文件即使前一段全是空白，也不报成空文件', () => {
    // 它是一份有内容的大文件，说它是空的就是把一件真实存在的东西说成不存在。
    const text = ' '.repeat(TEXT_PREVIEW_BYTE_LIMIT + 4096);
    const preview = textPreviewOf(utf8Base64Of(text));
    expect(preview.state).toBe('ready');
  });

  it('截断切在多字节字符中间时不误判成编码错误', () => {
    // 一个 ASCII 字节打头，后面全是三字节的汉字：截断点必然落在某个字的中间。
    const text = `x${'中'.repeat(Math.ceil(TEXT_PREVIEW_BYTE_LIMIT / 3) + 1024)}`;
    const preview = textPreviewOf(utf8Base64Of(text));
    expect(preview.state).toBe('ready');
    const ready = preview as { state: 'ready'; text: string; omittedBytes: number };
    // 半个字既不该变成替换字符，也不该让整份文件降级。
    expect(ready.text.includes('�')).toBe(false);
    expect(ready.omittedBytes).toBeGreaterThan(0);
  });
});
