/**
 * tasks 5.2 / 5.4：附件进历史只带**定位符**，字节一次都不重传；且引入即入日志，
 * 重放后引用完整。
 *
 * **这份用例数的是字节，不是字段。** 数字段太容易自欺：投影里有一个
 * `{ kind: 'blob', locator }` 块，并不能说明别处没有把同一张图展开成 base64 塞进
 * 某个文本块——一次"顺手兼容某个端点"的改动就会这么干，而按字段断言的用例
 * 会全绿通过。所以这里做三件事：
 *
 *  1. 把**每一轮真正装配出来的模型请求**序列化成字节，在里面搜这张图的多种可能形态
 *     （原始字节 / base64 / base64url / hex / latin1 文本）；
 *  2. 加一条**尺寸上限**：请求字节数远小于图片本身。它与编码方式无关——
 *     无论未来有人用什么新花样把字节塞进去（哪怕是 `[137,80,78,...]` 这种数字数组），
 *     只要塞进去了，尺寸就会当场爆掉；
 *  3. 给扫描器配**阳性对照**：故意把图片展开进一份请求，扫描器必须报警。
 *     没有这一条，前两条可能只是"扫了个寂寞"。
 *
 * 请求走 `createModelRequestAssembler`，不是自己拼一份历史：它内部强制
 * 「模型可见即已记录」不变量，附件若没落进日志，`assemble()` 当场抛错。
 */
import { Buffer } from 'node:buffer';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAttachmentStore, toMessageAttachment } from '@/attachment/store';
import type { AttachmentStore } from '@/attachment/types';
import { deriveMessages } from '@/session/derive';
import { openSessionLog, type SessionLog } from '@/session/log';
import { createModelRequestAssembler } from '@/session/request';
import type { BlobBlock, ModelMessage, SessionEvent } from '@/session/types';
import { createLocalBlobStore } from '@/store/local/blob-store';
import { createLocalDocStore } from '@/store/local/doc-store';
import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';

const SESSION_ID = 'sess-attach';
/** 十轮对话：一张图早期进来，此后每一轮都要被检查一遍。 */
const ROUNDS = 10;
/**
 * 图片 512 KiB；单轮请求的尺寸上限取它的十六分之一。
 *
 * 上限不是拍脑袋的紧箍咒，而是**与编码无关的那道闸**：只要图片以任何形式
 * （base64、hex、数字数组、二进制直塞）进了请求，尺寸立刻越过这条线。
 * 留 16 倍余量是为了让它对"历史随轮次自然变长"这件事完全不敏感——
 * 十轮对话的文本加起来也远够不到，因此它红了就只有一种解释。
 */
const IMAGE_BYTES = 512 * 1024;
const REQUEST_BYTE_CAP = IMAGE_BYTES / 16;

const encoder = new TextEncoder();

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-attach-history-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 确定性伪随机图片字节，开头是 PNG 魔数，中间夹着 NUL 与非法 UTF-8 序列。 */
function imageFixture(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0xff, 0xfe, 0x80, 0xc3, 0x28, 0xed, 0xa0, 0x80, 0x00], 8);
  let state = 0x2468ace0;
  for (let index = 18; index < size; index += 1) {
    state = (state * 1103515245 + 12345) >>> 0;
    bytes[index] = (state >>> 16) & 0xff;
  }
  return bytes;
}

/**
 * 取图片开头 24 字节作为特征串。
 *
 * 为什么用前缀而不是整张图：整张图作针，只抓得住"整张图被完整塞进去"；
 * 前缀连"塞了半张"也抓得住。取 24（3 的倍数）是为了 base64 对齐——
 * 前缀的 base64 编码正好是整张图 base64 的前缀，不会因补位而错开。
 */
function markerOf(image: Uint8Array): Uint8Array {
  return image.subarray(0, 24);
}

/** 一段字节可能以哪些形态混进请求。名字带着，报警时说得出是哪种。 */
function evidenceForms(marker: Uint8Array): readonly { name: string; needle: Uint8Array }[] {
  const buffer = Buffer.from(marker);
  return [
    { name: '原始字节', needle: marker },
    { name: 'base64', needle: encoder.encode(buffer.toString('base64').replace(/=+$/, '')) },
    { name: 'base64url', needle: encoder.encode(buffer.toString('base64url').replace(/=+$/, '')) },
    { name: 'hex', needle: encoder.encode(buffer.toString('hex')) },
    { name: 'latin1 文本', needle: encoder.encode(buffer.toString('latin1')) },
  ];
}

/**
 * 逐字节比对，返回第一处不同（相同则 `undefined`）。
 *
 * 不用 `expect([...a]).toEqual([...b])`：半兆字节的数组一旦不等，断言库渲染 diff
 * 要跑上几分钟——失败时慢到没法用的用例等于没有用例。
 */
function firstDifference(
  actual: Uint8Array,
  expected: Uint8Array,
): { index: number; actual: number | undefined; expected: number | undefined } | undefined {
  if (actual.byteLength !== expected.byteLength) {
    return { index: -1, actual: actual.byteLength, expected: expected.byteLength };
  }
  for (let index = 0; index < expected.byteLength; index += 1) {
    if (actual[index] !== expected[index]) {
      return { index, actual: actual[index], expected: expected[index] };
    }
  }
  return undefined;
}

function includesSequence(haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.byteLength === 0 || needle.byteLength > haystack.byteLength) {
    return false;
  }
  for (let start = 0; start <= haystack.byteLength - needle.byteLength; start += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.byteLength; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return true;
    }
  }
  return false;
}

/** 在一坨已序列化的字节里找图片痕迹，返回命中的形态名（空数组即干净）。 */
function traceOf(payload: Uint8Array, image: Uint8Array): string[] {
  return evidenceForms(markerOf(image))
    .filter((form) => includesSequence(payload, form.needle))
    .map((form) => form.name);
}

function serialize(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

function blobBlocksOf(messages: readonly ModelMessage[]): BlobBlock[] {
  return messages.flatMap((message) =>
    message.content.filter((block): block is BlobBlock => block.kind === 'blob'),
  );
}

interface Fixture {
  readonly events: EventStore<SessionEvent>;
  readonly attachments: AttachmentStore;
  readonly log: SessionLog;
}

function openFixture(): Fixture {
  const events = createLocalEventStore<SessionEvent>({ root: path.join(root, 'sessions') });
  return {
    events,
    attachments: createAttachmentStore({
      blobs: createLocalBlobStore({ root: path.join(root, 'blobs') }),
      docs: createLocalDocStore({ root: path.join(root, 'docs') }),
    }),
    log: openSessionLog({ store: events, sessionId: SESSION_ID }),
  };
}

/** 第 n 轮的三条事件：助手调工具、工具回结果、用户接着说。附件**只在开头出现一次**。 */
function roundEvents(round: number): readonly SessionEvent[] {
  return [
    {
      type: 'assistant.message',
      text: `第 ${round} 轮：我看看图里这段栈。`,
      toolCalls: [{ callId: `c${round}`, name: 'grep', input: { pattern: 'NullPointer' } }],
    },
    { type: 'tool.result', callId: `c${round}`, name: 'grep', output: `第 ${round} 轮命中 2 处` },
    { type: 'user.message', text: `第 ${round} 轮：继续。` },
  ];
}

describe('附件以定位符进入历史，字节不在每轮重传', () => {
  it('十轮请求里这张图的字节一次都没再出现，且每轮请求都远小于图片本身', async () => {
    const { attachments, log } = openFixture();
    const image = imageFixture(IMAGE_BYTES);
    const ref = await attachments.put(image, { mediaType: 'image/png', name: '报错.png' });
    const assembler = createModelRequestAssembler({ log });

    await log.append([
      { type: 'session.started', sessionId: SESSION_ID, cwd: '/w' },
      { type: 'system.prompt', text: '你是 Topos。' },
      {
        type: 'user.message',
        text: '这张图里的报错是什么？',
        attachments: [toMessageAttachment(ref)],
      },
    ]);

    let totalRequestBytes = 0;
    for (let round = 1; round <= ROUNDS; round += 1) {
      await log.append(roundEvents(round));
      // assemble() 内部强制「模型可见即已记录」：附件没落日志的话这里直接抛。
      const request = await assembler.assemble();
      const payload = serialize(request);
      totalRequestBytes += payload.byteLength;

      // 把轮次一起断言：失败时直接看得出是第几轮开始漏的。
      expect({ round, trace: traceOf(payload, image) }).toEqual({ round, trace: [] });
      expect({ round, overCap: payload.byteLength >= REQUEST_BYTE_CAP }).toEqual({
        round,
        overCap: false,
      });
      // 图片只被引用一次：多一次就是"又贴了一遍"，哪怕贴的只是定位符。
      expect(blobBlocksOf(request.messages)).toEqual([
        { kind: 'blob', locator: ref.locator, mediaType: 'image/png' },
      ]);
    }

    // 十轮请求**加起来**还没一张图大——这就是"不重传"最直白的说法。
    expect(totalRequestBytes).toBeLessThan(image.byteLength);
  });

  it('阳性对照：把图片展开进请求后扫描器必须报警——否则上一条只是扫了个寂寞', async () => {
    const { attachments, log } = openFixture();
    const image = imageFixture(IMAGE_BYTES);
    const ref = await attachments.put(image, { mediaType: 'image/png' });
    await log.append([
      { type: 'system.prompt', text: '你是 Topos。' },
      { type: 'user.message', text: '看图', attachments: [toMessageAttachment(ref)] },
    ]);
    const clean = await createModelRequestAssembler({ log }).assemble();

    // 四种"好心兼容某个端点"的展开方式，逐一模拟。
    const tampered = {
      base64: { ...clean, inline: Buffer.from(image).toString('base64') },
      base64url: { ...clean, inline: Buffer.from(image).toString('base64url') },
      hex: { ...clean, inline: Buffer.from(image).toString('hex') },
      numbers: { ...clean, inline: [...image] },
    };

    expect(traceOf(serialize(clean), image)).toEqual([]);
    expect(traceOf(serialize(tampered.base64), image)).toContain('base64');
    expect(traceOf(serialize(tampered.base64url), image)).toContain('base64url');
    expect(traceOf(serialize(tampered.hex), image)).toContain('hex');
    // 数字数组这种形态字节扫描抓不到，尺寸上限抓得到——两道闸互补。
    expect(traceOf(serialize(tampered.numbers), image)).toEqual([]);
    expect(serialize(tampered.numbers).byteLength).toBeGreaterThan(REQUEST_BYTE_CAP);
    expect(serialize(clean).byteLength).toBeLessThan(REQUEST_BYTE_CAP);
  });

  it('会话日志本身也只存定位符：落盘的事实里没有图片字节', async () => {
    const { attachments, log } = openFixture();
    const image = imageFixture(IMAGE_BYTES);
    const ref = await attachments.put(image, { mediaType: 'image/png' });

    await log.append([
      { type: 'user.message', text: '看图', attachments: [toMessageAttachment(ref)] },
      ...roundEvents(1),
    ]);

    const records = await log.records();
    const segments = await log.store.segments(log.streamId);
    const written = segments.reduce((sum, segment) => sum + segment.bytes, 0);

    expect(traceOf(serialize(records), image)).toEqual([]);
    expect(written).toBeLessThan(REQUEST_BYTE_CAP);
  });
});

describe('附件引入落成会话事件，重放时引用完整', () => {
  it('换个进程重新读盘：附件引用还在，且经定位符取回的字节与写入时逐字节一致', async () => {
    const first = openFixture();
    const image = imageFixture(IMAGE_BYTES);
    const ref = await first.attachments.put(image, { mediaType: 'image/png', name: '报错.png' });
    await first.log.append([
      { type: 'system.prompt', text: '你是 Topos。' },
      {
        type: 'user.message',
        text: '这张图里的报错是什么？',
        attachments: [toMessageAttachment(ref)],
      },
      ...roundEvents(1),
    ]);

    // 全新的 store 实例 + 全新的日志句柄 = 进程内什么都不剩，只有盘上的事实。
    const reopened = openFixture();
    const replayed = deriveMessages(SESSION_ID, await reopened.log.records());
    const [block] = blobBlocksOf(replayed.messages);

    expect(block).toEqual({ kind: 'blob', locator: ref.locator, mediaType: 'image/png' });
    expect(
      firstDifference(await reopened.attachments.get(block?.locator ?? ''), image),
    ).toBeUndefined();
    // 元数据同样活过重放：呈现层重开会话仍画得出"图片 · 64 KB"。
    expect(await reopened.attachments.stat(ref.locator)).toEqual(ref);
    // 重放出来的请求照样过得了「模型可见即已记录」这一关。
    await expect(
      createModelRequestAssembler({ log: reopened.log }).assemble(),
    ).resolves.toBeDefined();
  });

  it('日志里没有的附件不会凭空出现在历史里——投影不做任何补全', async () => {
    const { attachments, log } = openFixture();
    const ref = await attachments.put(imageFixture(1024), { mediaType: 'image/png' });
    await log.append([{ type: 'user.message', text: '这次没带图' }]);

    const history = deriveMessages(SESSION_ID, await log.records());

    expect(blobBlocksOf(history.messages)).toEqual([]);
    // 图确实存在于对象库里，只是没被引入会话——"存了"不等于"模型看得见"。
    expect(await attachments.stat(ref.locator)).toBeDefined();
  });
});
