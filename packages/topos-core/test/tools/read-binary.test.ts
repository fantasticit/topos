/**
 * `Read` 读到二进制时**要响亮地失败**，不许吐一堆替换字符。
 *
 * 这条是用户上传那条路直接踩出来的：他传进来的多半是截图、PDF、压缩包，而
 * `readFile` 按 UTF-8 解码——一个 PNG 进去，出来是几千个 `�`。模型看不出那是什么，
 * 只会当成"文件内容"接着往下推，而**没有任何一处报错**。这类失败最贵：它不是
 * 报错，是给了一个假答案。
 *
 * 判据是**结果的形态**：失败、且正文说得出"这是二进制、多大、下一步能干什么"。
 * 不断言具体措辞。
 *
 * 判「二进制」用 NUL 字节，与 `Grep` 那边同一条启发（`search-fs.ts` 的「含 NUL 的
 * 文件不出现在命中里」）。两处用同一条规矩，用户才不会遇到"搜得到却读不了"。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createReadTool } from '@/tools/fs-read';
import type { ToolContext } from '@/tools/types';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createNodePathResolver } from '@/node/path-resolver';

const roots: string[] = [];

/** 真临时目录 + 真解析器：路径闸门的契约由它自己说了算，替身编不出来。 */
function contextWith(files: Record<string, Uint8Array>): {
  context: ToolContext;
  marked: string[];
} {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'read-binary-')));
  roots.push(root);
  for (const [name, bytes] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  }
  const marked: string[] = [];
  const context = {
    policy: { workspaceRoot: root, mode: 'read-only' },
    resolver: createNodePathResolver(),
    fs: {
      readFile: async (p: string) => fs.readFileSync(p, 'utf8'),
      readBytes: async (p: string) => new Uint8Array(fs.readFileSync(p)),
      exists: async (p: string) => fs.existsSync(p),
    },
    ledger: { markRead: (p: string) => marked.push(p), hasRead: () => true },
  } as unknown as ToolContext;
  return { context, marked };
}

const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x01]);

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('Read 遇到二进制', () => {
  it('不返回乱码，而是失败', async () => {
    const read = createReadTool();

    const result = await read.execute(
      { path: 'uploads/截图.png' },
      contextWith({ 'uploads/截图.png': PNG_HEAD }).context,
    );

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain('�');
  });

  it('说得出它有多大——用户要据此判断下一步', async () => {
    const read = createReadTool();

    const result = await read.execute(
      { path: 'uploads/截图.png' },
      contextWith({ 'uploads/截图.png': PNG_HEAD }).context,
    );

    expect(result.output).toContain(String(PNG_HEAD.byteLength));
  });

  it('纯文本照读不误——这条闸门不许误伤', async () => {
    const read = createReadTool();
    const text = new TextEncoder().encode('第一行\n第二行\n');

    const result = await read.execute(
      { path: 'notes.md' },
      contextWith({ 'notes.md': text }).context,
    );

    expect([result.ok, result.output]).toEqual([true, '第一行\n第二行\n']);
  });

  it('空文件不算二进制', async () => {
    const read = createReadTool();

    const result = await read.execute(
      { path: 'empty.txt' },
      contextWith({ 'empty.txt': new Uint8Array() }).context,
    );

    expect(result.ok).toBe(true);
  });

  it('二进制不进「读过」登记册——没读到内容就不算读过', async () => {
    const read = createReadTool();
    const { context, marked } = contextWith({ 'a.bin': PNG_HEAD });

    await read.execute({ path: 'a.bin' }, context);

    expect(marked).toEqual([]);
  });
});
