/**
 * **传一张图做主题，刷新之后它还得在。**
 *
 * 用户实测：上传图片制作主题，刷新之后图片没了。
 *
 * 这条链上有三个各自都能让图片消失的地方，而它们只在**载荷足够大**时才暴露：
 *
 *  1. **WebSocket 分片**。壳是 WKWebView，对大文本会拆成「TEXT FIN=0 +
 *     CONTINUATION*」。控制面是自写的帧解码，把每一帧当一条完整消息时，
 *     第一片就是不完整的 JSON——`@topos/plugin-app-theme.skin-save` 那次调用压根到不了宿主。
 *  2. **扩展长度编码**。几 MB 的分片单帧也会超过 125 字节，走 16 位或 64 位长度字段。
 *     只用短帧测过的解码器在这里会读错偏移。
 *  3. **保存顺序**。先记住 `skinId` 再存皮肤的话，皮肤那一步失败时盘上留下的是一个
 *     指向不存在皮肤的指针——刷新之后界面退回缺省，而"记住"那一步是成功的。
 *
 * 判据落在**盘上读回来的那张图**：不是"调用没抛错"，也不是"帧解出来了"。
 * 一张 3 MB 的 data URL 进去，读回来必须一个字节不差。
 */
import { PassThrough } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';
import { readUserSkin } from '@topos/plugin-app-theme';
import { attachWs } from '@/ws.js';

const dirs: string[] = [];
const hosts: ToposHost[] = [];

afterEach(async () => {
  hosts.splice(0).forEach((one) => {
    one.dispose();
  });
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHost(): Promise<{ host: ToposHost; home: string }> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-skinbig-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  hosts.push(host);
  return { host, home };
}

/** 一张**大**图：3 MB 的 base64 载荷，与用户真的拖进来的那种量级相当。 */
function bigDataUrl(): string {
  return `data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}`;
}

function skinPayload(hero: string) {
  return {
    schemaVersion: 1,
    id: 'photo-skin',
    name: '照片主题',
    origin: 'user',
    appearance: 'dark',
    hero,
    colors: { accent: '#1A2B3C', secondary: '#4D5E6F', surface: '#000000', text: '#FFFFFF' },
  };
}

/**
 * 把一条文本按 WKWebView 的方式**拆成多帧**发进去：首帧 TEXT/FIN=0，
 * 其余 CONTINUATION，最后一帧 FIN=1。掩码位不设——服务端两种都要收。
 */
function fragmentedFrames(text: string, chunkSize: number): Buffer {
  const body = Buffer.from(text, 'utf8');
  const frames: Buffer[] = [];
  for (let offset = 0; offset < body.length; offset += chunkSize) {
    const slice = body.subarray(offset, offset + chunkSize);
    const first = offset === 0;
    const last = offset + chunkSize >= body.length;
    frames.push(Buffer.concat([header(first ? 0x1 : 0x0, last, slice.length), slice]));
  }
  return Buffer.concat(frames);
}

/** 帧头。长度按 RFC 6455 的三档编码——大载荷正好走后两档。 */
function header(opcode: number, fin: boolean, length: number): Buffer {
  const flags = (fin ? 0x80 : 0) | opcode;
  if (length < 126) {
    return Buffer.from([flags, length]);
  }
  if (length < 65_536) {
    const buffer = Buffer.alloc(4);
    buffer[0] = flags;
    buffer[1] = 126;
    buffer.writeUInt16BE(length, 2);
    return buffer;
  }
  const buffer = Buffer.alloc(10);
  buffer[0] = flags;
  buffer[1] = 127;
  buffer.writeBigUInt64BE(BigInt(length), 2);
  return buffer;
}

async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 20_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

describe('几 MB 的主题图走控制面', () => {
  it('拆成上百帧发过来，宿主拼得回同一条调用', async () => {
    const socket = new PassThrough();
    const seen: string[] = [];
    attachWs(socket, async (text) => {
      seen.push(text);
    });
    const message = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: '@topos/plugin-app-theme.skin-save',
      params: skinPayload(bigDataUrl()),
    });

    // 32 KB 一片：真实 WebView 的分片量级，几 MB 会拆成上百片。
    socket.write(fragmentedFrames(message, 32 * 1024));
    await waitFor('拼完那条消息', () => seen.length > 0);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(message);
  });

  it('拼回来那条调用真的把图写进了盘上，且读回来一字节不差', async () => {
    const { host, home } = await tempHost();
    const hero = bigDataUrl();

    const response = (await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: '@topos/plugin-app-theme.skin-save',
      params: skinPayload(hero),
    })) as { error?: unknown };

    expect(response.error).toBeUndefined();
    // **判据落在盘上**：不是"调用没抛错"。刷新之后界面读的正是这一份。
    expect(readUserSkin(home, 'photo-skin')?.hero).toBe(hero);
  });

  it('单帧但超过 125 字节的长度编码也认——扩展长度那两档不能只支持短帧', async () => {
    const socket = new PassThrough();
    const seen: string[] = [];
    attachWs(socket, async (text) => {
      seen.push(text);
    });
    const message = JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'x',
      params: 'y'.repeat(70_000),
    });

    socket.write(
      Buffer.concat([header(0x1, true, Buffer.byteLength(message)), Buffer.from(message)]),
    );
    await waitFor('收到那条消息', () => seen.length > 0);

    expect(seen[0]).toBe(message);
  });
});

/**
 * **多字节字符被劈在分片边界上。**
 *
 * 皮肤名缺省就是中文（`我的主题`），而分片边界落在哪儿由 WebView 按字节算——
 * 一个 UTF-8 字符正好跨两片时，逐片 `toString('utf8')` 再拼接会得到两个替换字符
 * （`\uFFFD`），`JSON.parse` 当场失败，**图又丢了**：正是这次要修的那个 bug 换个
 * 触发条件回来。所以必须先 `Buffer.concat` 再一次性解码。
 *
 * 现有两条用例躲开了这个边界（一条把中文整个放在第二帧、一条是纯 ASCII）。
 */
describe('分片边界劈开一个中文字符', () => {
  it('拼回来还是原文，不是替换字符', async () => {
    const socket = new PassThrough();
    const seen: string[] = [];
    attachWs(socket, async (text) => {
      seen.push(text);
    });
    const message = JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'x', params: '我的主题' });
    const body = Buffer.from(message, 'utf8');
    // 找一个落在多字节字符**中间**的切点：从末尾往前数几个字节，必然劈开中文。
    const cut = body.length - 4;
    const head = body.subarray(0, cut);
    const tail = body.subarray(cut);

    socket.write(
      Buffer.concat([header(0x1, false, head.length), head, header(0x0, true, tail.length), tail]),
    );
    await waitFor('拼完那条消息', () => seen.length > 0);

    expect(seen[0]).toBe(message);
    expect(seen[0]).not.toContain('\uFFFD');
  });
});

/**
 * **一条永不结束的消息不许把内存吃光。**
 *
 * 重组是本次新增的放大面：改动前每帧交付完就撒手，现在 `pending` 会一直攒着。
 * 一个坏客户端（或被中间人截断的连接）一直发 `FIN=0`，一条连接就能把 sidecar
 * 撑到 OOM——而控制面除了握手令牌之外没有任何帧尺寸门。
 *
 * 判据落在**连接被关掉**上，不落在"内存涨了多少"（那测不稳）。
 */
describe('永不结束的分片消息', () => {
  it('超过上限就收场，并且留痕', async () => {
    const socket = new PassThrough();
    const seen: string[] = [];
    const errors: unknown[] = [];
    attachWs(
      socket,
      async (text) => {
        seen.push(text);
      },
      (error) => {
        errors.push(error);
      },
    );

    /*
     * 判据是**那条留痕**，不是 socket 的 `'end'`：`PassThrough` 上调 `close()`
     * 不会触发它（第一版就等错了这个信号，20 秒超时）。而静默断连与"网络抖了
     * 一下"在客户端看来一模一样，所以留痕本身就是要守的行为。
     */
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    for (let sent = 0; sent < 40 * 1024 * 1024; sent += chunk.length) {
      socket.write(Buffer.concat([header(sent === 0 ? 0x1 : 0x0, false, chunk.length), chunk]));
      if (errors.length > 0) {
        break;
      }
    }
    await waitFor('那条留痕', () => errors.length > 0);

    // 一条都没交付：那条消息从头到尾就没结束过。
    expect(seen).toEqual([]);
  }, 60_000);
});
