/**
 * 浏览器（桌面壳是 WKWebView）对大文本会拆成「首帧 TEXT FIN=0 + 后续
 * CONTINUATION」。控制面是自写的帧解码，之前把每一帧当一条完整消息：
 * `@topos/plugin-app-theme.skin-save` 带着数 MB 的 data URL 过来时，第一帧 JSON 不完整被丢掉，
 * continuation 的 opcode 0 被静默忽略，主题目录永远不会出现。
 *
 * 判据落在「拼回来是一条消息」，不是帧头长什么样。
 */
import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { attachWs } from '@/ws.js';

/** 未掩码数据帧。长度必须 < 126——这组用例要测的是 FIN / opcode，不是扩展长度。 */
function dataFrame(opcode: number, payload: string, fin: boolean): Buffer {
  const body = Buffer.from(payload, 'utf8');
  return Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode, body.length]), body]);
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe('文本消息被拆成多帧', () => {
  it('TEXT 未结束 + CONTINUATION 结束，拼成一条交给处理函数', async () => {
    const socket = new PassThrough();
    const seen: string[] = [];
    attachWs(socket, (text) => {
      seen.push(text);
    });

    socket.write(dataFrame(0x1, '{"method":"@topos/plugin-app-theme.skin-save","hero":"', false));
    socket.write(dataFrame(0x0, '很长的图"}', true));
    await settle();

    expect(seen).toEqual(['{"method":"@topos/plugin-app-theme.skin-save","hero":"很长的图"}']);
  });
});
