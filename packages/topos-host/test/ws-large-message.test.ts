/**
 * 控制面收一条**大消息**：闸门要真的关上，代价不能是平方的。
 *
 * ## 守的是哪一下
 *
 * 用户在 Windows 上传技能压缩包，点安装之后一直转。追下来发现整条路是
 * 「读文件 → base64（+37%）→ JSON 串 → WebSocket → 解码 → 写回盘」，而这一层
 * 有两处缺陷各自都能把它拖死或放行：
 *
 *  1. **上限只关了一半。** `MAX_MESSAGE_BYTES` 只在 `OP_CONT`（分片）那一支检查。
 *     发单帧的客户端完全不受限——实测 40 MB 单帧畅通无阻。而那个常量存在的理由
 *     写在它自己的注释里：「一条连接就能把 sidecar 撑到 OOM」。只挡分片等于
 *     把门锁在了一扇没关的窗户旁边。
 *  2. **累积是平方的。** 每个 TCP 分片都 `Buffer.concat([buffer, chunk])` 再
 *     `Buffer.from(...)` 复制一遍——已收到的全部数据每来一片就重抄两遍。
 *     实测 16 MB 要 454 ms、40 MB 要 4.3 s，而同一个文件里第 133 行的注释
 *     刚讲过同一个教训（「两万片实测 596ms」）——那一处修了，这一处没有。
 *
 * ## 为什么第二条测的是**复制量**而不是耗时
 *
 * 耗时判据试过两版都不行：绝对阈值随机器快慢漂移；「4 倍数据不到 8 倍耗时」
 * 单跑分得开（9.2 → 3.9），一进全量并发就红——CPU 一争，噪声压过信号。
 * 那是 flaky，而正确反应是换一个不受负载影响的判据，不是把阈值放宽到噪声之上。
 *
 * O(n²) 的本质是重抄，而重抄是**数得出来**的：`Buffer.concat` 的产出总字节。
 * 详见那条用例自己的说明。
 */
import { PassThrough } from 'node:stream';

import { MAX_CONTROL_MESSAGE_BYTES } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import { attachWs } from '@/ws.js';

/**
 * 一条消息攒到多大就不再攒。**从协议层取，不再自己抄一份**。
 *
 * 从前这里是第三份 `32 * 1024 * 1024`（另外两份在 `ws.ts` 与 `control-limits.ts`），
 * 注释写着「改了这里要连带改那里」——那句话本身就是承认没有任何机制守着它。
 *
 * 这一份改成引用之后，下面那条**尺寸写死的**「上限之内的大消息照常交付」就成了
 * 接线证据：把协议层那个数调小，收的这一侧必须跟着变严，那条用例因此变红。
 * 收的一侧要是仍抱着自己那份字面量，它会一直绿着——而那正是要防的漂移。
 */
const MAX_MESSAGE_BYTES = MAX_CONTROL_MESSAGE_BYTES;

/**
 * 按 RFC 6455 编一个**客户端发来的**帧：带掩码（客户端必须掩码），
 * 长度按大小选 7 / 16 / 64 位那三种编码。
 */
function clientFrame(payload: Buffer, opcode: number, fin: boolean): Buffer {
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const masked = Buffer.alloc(payload.length);
  for (let index = 0; index < payload.length; index += 1) {
    masked[index] = (payload[index] ?? 0) ^ (mask[index % 4] ?? 0);
  }
  const first = (fin ? 0x80 : 0x00) | opcode;
  let header: Buffer;
  if (payload.length < 126) {
    header = Buffer.from([first, 0x80 | payload.length]);
  } else if (payload.length < 65_536) {
    header = Buffer.alloc(4);
    header[0] = first;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = first;
    header[1] = 0x80 | 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(payload.length, 6);
  }
  return Buffer.concat([header, mask, masked]);
}

interface Received {
  readonly text: string | undefined;
  readonly errored: boolean;
}

/**
 * 把一串帧按 `chunkBytes` 切成 TCP 分片喂进去，等到「收到一条完整消息」
 * 或「这一层报错」为止。
 */
async function feed(frames: Buffer, chunkBytes: number): Promise<Received> {
  const socket = new PassThrough();
  let text: string | undefined;
  let errored = false;
  const settled = new Promise<void>((resolve) => {
    attachWs(
      socket,
      (received) => {
        text = received;
        resolve();
      },
      () => {
        errored = true;
        resolve();
      },
    );
  });
  for (let at = 0; at < frames.length; at += chunkBytes) {
    socket.write(frames.subarray(at, Math.min(at + chunkBytes, frames.length)));
  }
  await settled;
  return { text, errored };
}

/** 一条 `size` 字节的**单帧**文本消息。 */
function singleFrame(size: number): Buffer {
  return clientFrame(Buffer.alloc(size, 0x61), 0x1, true);
}

describe('控制面的消息上限对单帧同样生效', () => {
  /**
   * **超限的单帧必须被挡下。** 分片那一支已经挡了，而一个要撑爆 sidecar 的客户端
   * 没有任何理由替我们选择分片——它当然会挑不受检查的那条路。
   */
  it('超过上限的单帧被拒，不交给上层', async () => {
    const received = await feed(singleFrame(MAX_MESSAGE_BYTES + 1024), 1024 * 1024);

    expect(received.errored).toBe(true);
    expect(received.text).toBeUndefined();
  }, 120_000);

  /** 上限之内的照旧原样交付——挡的是超限，不是"大"。 */
  it('上限之内的大消息照常交付', async () => {
    const size = 4 * 1024 * 1024;
    const received = await feed(singleFrame(size), 1024 * 1024);

    expect(received.errored).toBe(false);
    expect(received.text?.length).toBe(size);
  }, 120_000);

  /** 分片那一支原本就挡得住，不能因为补了单帧那一支就丢掉。 */
  it('超过上限的分片消息仍被拒', async () => {
    const piece = 4 * 1024 * 1024;
    const pieces = Math.ceil(MAX_MESSAGE_BYTES / piece) + 1;
    const frames: Buffer[] = [clientFrame(Buffer.alloc(piece, 0x61), 0x1, false)];
    for (let index = 1; index < pieces; index += 1) {
      frames.push(clientFrame(Buffer.alloc(piece, 0x61), 0x0, index === pieces - 1));
    }
    const received = await feed(Buffer.concat(frames), 1024 * 1024);

    expect(received.errored).toBe(true);
    expect(received.text).toBeUndefined();
  }, 120_000);
});

describe('收一条大消息不该把它反复重抄', () => {
  /**
   * **判据是复制量，不是耗时。**
   *
   * 先写的是「4 倍数据耗时不到 8 倍」，单跑得出 9.2 → 3.9 的区分，看着够用；
   * 但放进全量（一百个测试文件并发）就红了——CPU 一争，计时噪声就压过了信号。
   * 那是 flaky，而正确反应不是把阈值放宽到噪声之上（那会连真的回归一起放过），
   * 是**换一个不受负载影响的判据**。
   *
   * O(n²) 的本质是"每来一片就把已收到的全部重抄一遍"，而重抄这件事本身
   * 是数得出来的：`Buffer.concat` 的产出总字节。收一条 n 字节的消息，
   * 线性实现只在收全时合并一次（≈ n），平方实现是 ≈ n²/(2·片长)。
   *
   * 8 MB / 64 KB 分片：线性 ≈ 8 MB，平方 ≈ 512 MB。界取在 3 倍载荷——
   * 两者之间隔着两个数量级，放不下第三种可能，且与机器快慢完全无关。
   */
  it('收一条 8 MB 的消息，合并出来的总字节不到载荷的 3 倍', async () => {
    const size = 8 * 1024 * 1024;
    // 帧要在装 spy **之前**造好：构造它自己也用 concat，那部分不该算进来。
    const frame = singleFrame(size);

    const spy = vi.spyOn(Buffer, 'concat');
    try {
      await feed(frame, 64 * 1024);
      const copied = spy.mock.results.reduce(
        (sum, one) => sum + (one.type === 'return' ? (one.value as Buffer).length : 0),
        0,
      );
      expect(copied).toBeLessThan(size * 3);
    } finally {
      spy.mockRestore();
    }
  }, 120_000);
});
