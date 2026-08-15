/**
 * tasks 5.1 / 5.3：附件接缝的存取语义。
 *
 * 本文件守四条，每条都是"看起来显然、实现起来很容易走样"的那种：
 *
 *  - **逐字节一致**：附件是二进制，不是文本。任何一处把它当字符串处理（decode 再
 *    encode、按行读、当 UTF-8 拼接）都会在含 NUL 与非法 UTF-8 序列的内容上现形——
 *    所以夹具刻意由这类字节组成，且用例先自证"这段字节确实不是合法 UTF-8"。
 *  - **内容寻址**：同样的字节存两次得到同一个定位符，库里只有一份。
 *  - **`stat` 不读字节**：呈现层为了画一行"图片 · 240 KB"把整张图读进内存是荒唐的。
 *    这条不能靠读代码保证，得让被注入的 `BlobStore` 自己记账并在被读时炸掉。
 *  - **失败走错误通道且给得出可读原因**：找不到与格式非法是两码事，混成一种，
 *    调用方就只能去猜。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAttachmentStore } from '@/attachment/store';
import { AttachmentError } from '@/attachment/types';
import { createLocalBlobStore } from '@/store/local/blob-store';
import { createLocalDocStore } from '@/store/local/doc-store';
import type { BlobStore, DocKey, DocStore } from '@/store/types';

/** 格式合法（64 位十六进制）但库里没有的定位符：用来区分"找不到"与"格式错"。 */
const ABSENT_LOCATOR = 'b'.repeat(64);

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-attachment-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/**
 * 一段**真二进制**：PNG 魔数打头，中间塞进 NUL、孤立延续字节（0x80）、
 * 非法起始字节（0xFF/0xFE）、被截断的多字节序列（0xC3 0x28）与代理区编码
 * （0xED 0xA0 0x80）。其余部分是确定性伪随机字节，保证每次跑的是同一段内容。
 */
function binaryFixture(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0xff, 0xfe, 0x80, 0xc3, 0x28, 0xed, 0xa0, 0x80, 0x00], 8);
  let state = 0x12345678;
  for (let index = 18; index < size; index += 1) {
    state = (state * 1103515245 + 12345) >>> 0;
    bytes[index] = (state >>> 16) & 0xff;
  }
  return bytes;
}

/**
 * 逐字节比对，返回第一处不同（相同则 `undefined`）。
 *
 * 不用 `expect([...a]).toEqual([...b])`：几千个元素的数组一旦不等，
 * 断言库会去渲染一份巨型 diff，跑一次要好几分钟——**失败时慢到没法用的用例，
 * 等于没有用例**。这里失败只报一处坐标，够定位，也够快。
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

function localStores(): { blobs: BlobStore; docs: DocStore } {
  return {
    blobs: createLocalBlobStore({ root: path.join(root, 'blobs') }),
    docs: createLocalDocStore({ root: path.join(root, 'docs') }),
  };
}

/** 记账用的 `BlobStore` 包装：谁读了字节、读了多少，全都留痕。 */
interface BlobAccess {
  getCalls: number;
  bytesRead: number;
  statCalls: number;
}

function accounting(inner: BlobStore, access: BlobAccess): BlobStore {
  return {
    put: (content) => inner.put(content),
    async get(locator) {
      access.getCalls += 1;
      const bytes = await inner.get(locator);
      access.bytesRead += bytes.byteLength;
      return bytes;
    },
    stat(locator) {
      access.statCalls += 1;
      return inner.stat(locator);
    },
  };
}

describe('attachment/store 定位符化存取', () => {
  it('定位符回读逐字节一致——含 NUL 与非 UTF-8 序列也不走样', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });
    const image = binaryFixture(4096);

    // 先自证夹具确实"文本处理不了"：decode 再 encode 一定回不到原样。
    const roundTrippedAsText = new TextEncoder().encode(new TextDecoder().decode(image));
    expect(firstDifference(roundTrippedAsText, image)).toBeDefined();

    const ref = await store.put(image, { mediaType: 'image/png', name: '报错截图.png' });
    const read = await store.get(ref.locator);

    expect(firstDifference(read, image)).toBeUndefined();
    expect(ref.bytes).toBe(image.byteLength);
  });

  it('空附件（零字节）也是合法内容，存得进也取得回', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });

    const ref = await store.put(new Uint8Array(0));

    expect(ref.bytes).toBe(0);
    expect((await store.get(ref.locator)).byteLength).toBe(0);
  });

  it('同样的字节存两次得到同一个定位符，库里只有一份', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });
    const image = binaryFixture(2048);

    const first = await store.put(image, { name: 'a.png' });
    const second = await store.put(binaryFixture(2048), { name: 'b.png' });

    expect(second.locator).toBe(first.locator);
    expect(await blobs.list?.()).toHaveLength(1);
  });

  it('内容不同则定位符不同——去重不是把不同的东西也合并了', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });

    const first = await store.put(binaryFixture(2048));
    const second = await store.put(binaryFixture(2049));

    expect(second.locator).not.toBe(first.locator);
  });

  it('stat 只问元数据，一个字节都不读', async () => {
    const { blobs, docs } = localStores();
    const access: BlobAccess = { getCalls: 0, bytesRead: 0, statCalls: 0 };
    const store = createAttachmentStore({ blobs: accounting(blobs, access), docs });
    const image = binaryFixture(240 * 1024);

    const ref = await store.put(image, { mediaType: 'image/png', name: '大图.png' });
    const before = { ...access };
    const seen = await store.stat(ref.locator);

    expect(seen).toEqual({
      locator: ref.locator,
      bytes: image.byteLength,
      mediaType: 'image/png',
      name: '大图.png',
    });
    // 记账不是摆设：stat 之后读字节的次数与读到的字节数**一点没变**。
    expect(access.getCalls).toBe(before.getCalls);
    expect(access.bytesRead).toBe(before.bytesRead);
    expect(access.statCalls).toBe(before.statCalls + 1);
  });

  it('取字节这条路在 stat 里根本不通：读字节就炸的后端也照样 stat 得出来', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });
    const ref = await store.put(binaryFixture(1024), { mediaType: 'image/png' });

    // 这个后端只要被读字节就炸——比数计数器更硬：实现里但凡有一条路径去取字节，
    // 这条用例就红，无论它是为了算大小、猜类型还是"顺手校验一下"。
    const refuseBytes: BlobStore = {
      put: (content) => blobs.put(content),
      get: () => {
        throw new Error('stat 不该读字节');
      },
      stat: (locator) => blobs.stat(locator),
    };

    const seen = await createAttachmentStore({ blobs: refuseBytes, docs }).stat(ref.locator);

    expect(seen?.bytes).toBe(1024);
    expect(seen?.mediaType).toBe('image/png');
  });

  it('stat 不存在的定位符返回 undefined——"没有"是正常状态，不是异常', async () => {
    const { blobs, docs } = localStores();

    await expect(
      createAttachmentStore({ blobs, docs }).stat(ABSENT_LOCATOR),
    ).resolves.toBeUndefined();
  });

  it('get 不存在的定位符抛 AttachmentError(attachment-not-found)，且原因里带着定位符', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });

    const failure = await store.get(ABSENT_LOCATOR).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AttachmentError);
    expect((failure as AttachmentError).code).toBe('attachment-not-found');
    // 不断言文案，只要求原因里能看见是**哪个**定位符找不到——否则排障时无从下手。
    expect((failure as AttachmentError).message).toContain(ABSENT_LOCATOR);
  });

  it('格式非法的定位符归为 invalid-input，与"找不到"分成两码事', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });

    const failure = await store.get('../../etc/hosts').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AttachmentError);
    expect((failure as AttachmentError).code).toBe('invalid-input');
  });

  it('非字节内容在写入前就被拒——过不了类型的调用方（协议帧、JS 消费者）不该悄悄写进一坨垃圾', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });

    const failure = await store
      .put('不是字节' as unknown as Uint8Array)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AttachmentError);
    expect((failure as AttachmentError).code).toBe('invalid-input');
  });
});

describe('attachment/store 元数据边车', () => {
  it('重存同样的字节但不带元数据时，既有的媒体类型不被抹掉', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });
    const image = binaryFixture(512);

    await store.put(image, { mediaType: 'image/png', name: '初版.png' });
    const again = await store.put(image);

    expect(again.mediaType).toBe('image/png');
    expect((await store.stat(again.locator))?.name).toBe('初版.png');
  });

  it('带了新元数据就以新的为准，且 put 的返回与随后的 stat 一致', async () => {
    const { blobs, docs } = localStores();
    const store = createAttachmentStore({ blobs, docs });
    const image = binaryFixture(512);

    await store.put(image, { mediaType: 'image/png', name: '旧名.png' });
    const renamed = await store.put(image, { name: '新名.png' });

    expect(renamed).toEqual(await store.stat(renamed.locator));
    expect(renamed.name).toBe('新名.png');
    expect(renamed.mediaType).toBe('image/png');
  });

  it('元数据活过进程重启：换一套 store 实例读同一个根，结论相同', async () => {
    const first = localStores();
    const ref = await createAttachmentStore(first).put(binaryFixture(256), {
      mediaType: 'image/png',
      name: '截图.png',
    });

    const reopened = await createAttachmentStore(localStores()).stat(ref.locator);

    expect(reopened).toEqual(ref);
  });

  it('元数据边车损坏时显式报错，绝不静默退化成"这份附件没有元数据"', async () => {
    const { blobs, docs } = localStores();
    const ref = await createAttachmentStore({ blobs, docs }).put(binaryFixture(64), {
      mediaType: 'image/png',
    });
    // 边车被人手改坏（或半截写入残留）：读出来的不是 JSON。
    const corrupt: DocStore = {
      read: async () => '{ 这不是 JSON',
      write: (key: DocKey, contents: string) => docs.write(key, contents),
      exists: (key: DocKey) => docs.exists(key),
      delete: (key: DocKey) => docs.delete(key),
      list: (prefix?: DocKey) => docs.list(prefix),
    };

    const failure = await createAttachmentStore({ blobs, docs: corrupt })
      .stat(ref.locator)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AttachmentError);
    expect((failure as AttachmentError).message).toContain(ref.locator);
  });
});
