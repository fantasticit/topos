/**
 * 主模型接受图像输入（`ToolContext.imageInput`）时，`Read` 对图片返回**图像附件**而不是
 * 二进制失败：字节写进对象库，结果里带定位符与 `modelVisible`，由投影送进下一次请求。
 *
 * 不接受图像时一切照旧（`read-binary.test.ts` 那几条）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createNodePathResolver } from '@/node/path-resolver';
import { createReadTool, MAX_READ_IMAGE_BYTES } from '@/tools/fs-read';
import type { ToolContext } from '@/tools/types';

const roots: string[] = [];

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x01]);

function contextWith(
  files: Record<string, Uint8Array>,
  imageInput: boolean,
): { context: ToolContext; stored: Uint8Array[] } {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'read-image-')));
  roots.push(root);
  for (const [name, bytes] of Object.entries(files)) {
    fs.writeFileSync(path.join(root, name), bytes);
  }
  const stored: Uint8Array[] = [];
  const context = {
    policy: { workspaceRoot: root, mode: 'read-only' },
    resolver: createNodePathResolver(),
    fs: { readBytes: async (p: string) => new Uint8Array(fs.readFileSync(p)) },
    blobs: {
      put: async (bytes: Uint8Array) => {
        stored.push(bytes);
        return { locator: `blob-${String(stored.length)}`, bytes: bytes.byteLength };
      },
    },
    ledger: { markRead: () => undefined, hasRead: () => true },
    imageInput,
  } as unknown as ToolContext;
  return { context, stored };
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('Read 图片 · 主模型接受图像', () => {
  it('成功，字节进对象库，附件带定位符、媒体类型与 modelVisible', async () => {
    const { context, stored } = contextWith({ 'shot.png': PNG }, true);

    const result = await createReadTool().execute({ path: 'shot.png' }, context);

    expect(result.ok).toBe(true);
    expect(stored).toEqual([PNG]);
    expect(result.attachments).toEqual([
      expect.objectContaining({ locator: 'blob-1', mediaType: 'image/png', modelVisible: true }),
    ]);
  });

  it('不接受图像时仍是二进制失败，什么都不写进对象库', async () => {
    const { context, stored } = contextWith({ 'shot.png': PNG }, false);

    const result = await createReadTool().execute({ path: 'shot.png' }, context);

    expect(result.ok).toBe(false);
    expect(result.attachments).toBeUndefined();
    expect(stored).toEqual([]);
  });

  it('认不出的二进制即便接受图像也照旧失败', async () => {
    const { context, stored } = contextWith({ 'a.bin': new Uint8Array([1, 0, 2, 0]) }, true);

    const result = await createReadTool().execute({ path: 'a.bin' }, context);

    expect(result.ok).toBe(false);
    expect(stored).toEqual([]);
  });

  it.each([
    ['GIF', [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x00], false],
    ['只有前四字节的 PNG', [0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x00], false],
    ['缺 RIFF 的 WebP', [0, 0, 0, 0, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], false],
    ['RIFF…WEBP', [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], true],
  ] as const)('文件头：%s → 作为图像 = %s', async (_, head, accepted) => {
    const { context } = contextWith({ 'x.img': new Uint8Array(head) }, true);

    const result = await createReadTool().execute({ path: 'x.img' }, context);

    expect(result.attachments !== undefined).toBe(accepted);
  });

  it('超过上限的图拒绝，且不写进对象库', async () => {
    const huge = new Uint8Array(MAX_READ_IMAGE_BYTES + 1);
    huge.set(PNG);
    const { context, stored } = contextWith({ 'huge.png': huge }, true);

    const result = await createReadTool().execute({ path: 'huge.png' }, context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
    expect(stored).toEqual([]);
  });

  it('描述只在接受图像时提到图片——与事实同条件', () => {
    const plain = createReadTool().description;
    const visual = createReadTool({ imageInput: true }).description;

    expect(visual.startsWith(plain)).toBe(true);
    expect(visual.length).toBeGreaterThan(plain.length);
    expect(plain).not.toMatch(/PNG/u);
  });
});
