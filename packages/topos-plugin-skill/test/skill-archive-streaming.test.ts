/**
 * 大技能包不能先整体读进一个 Buffer。那条路径会让压缩包大小受单个 JS 内存对象上限
 * 约束，解压时还会同时驻留压缩前后的两份内容；桌面端即使只传本机路径也绕不开。
 */
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const wholeFileReads = vi.hoisted(() => vi.fn());
const replacement = vi.hoisted(
  (): { path: string | undefined; bytes: Buffer | undefined; opens: number } => ({
    path: undefined,
    bytes: undefined,
    opens: 0,
  }),
);

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: async (...args: Parameters<typeof actual.readFile>) => {
      wholeFileReads(args[0]);
      return await actual.readFile(...args);
    },
    open: async (...args: Parameters<typeof actual.open>) => {
      if (args[0] === replacement.path) {
        replacement.opens += 1;
        if (replacement.opens === 3 && replacement.bytes !== undefined) {
          await actual.writeFile(replacement.path, replacement.bytes);
        }
      }
      return await actual.open(...args);
    },
  };
});

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    createReadStream: (...args: Parameters<typeof actual.createReadStream>) => {
      if (args[0] === replacement.path && replacement.bytes !== undefined) {
        actual.writeFileSync(replacement.path, replacement.bytes);
      }
      return actual.createReadStream(...args);
    },
  };
});

import { extractArchive } from '@/archive';

import { makeTarGz, makeZip } from './support/archive';

const dirs: string[] = [];

afterEach(async () => {
  wholeFileReads.mockClear();
  replacement.path = undefined;
  replacement.bytes = undefined;
  replacement.opens = 0;
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-archive-stream-'));
  dirs.push(made);
  return made;
}

async function writeSparseZip(target: string): Promise<void> {
  const bytes = makeZip([{ name: 'demo/SKILL.md', contents: '# sparse\n' }]);
  const end = Buffer.from(bytes.subarray(bytes.byteLength - 22));
  const oldDirectoryOffset = end.readUInt32LE(16);
  const local = bytes.subarray(0, oldDirectoryOffset);
  const directory = bytes.subarray(oldDirectoryOffset, bytes.byteLength - end.byteLength);
  const directoryOffset = 2 * 1024 * 1024 * 1024 + 4096;
  end.writeUInt32LE(directoryOffset, 16);
  const file = await open(target, 'w');
  try {
    await file.write(local, 0, local.byteLength, 0);
    await file.write(directory, 0, directory.byteLength, directoryOffset);
    await file.write(end, 0, end.byteLength, directoryOffset + directory.byteLength);
  } finally {
    await file.close();
  }
}

describe('大压缩包按流处理', () => {
  it('安装时不把压缩包整体读入单个内存对象', async () => {
    const home = await tempDir();
    const archive = path.join(home, 'demo.tar.gz');
    const destination = path.join(home, 'out');
    await writeFile(archive, makeTarGz([{ name: 'demo/SKILL.md', contents: '# demo\n' }]));
    wholeFileReads.mockClear();

    await extractArchive(archive, destination);

    expect(wholeFileReads).not.toHaveBeenCalled();
    expect(await readFile(path.join(destination, 'demo', 'SKILL.md'), 'utf8')).toBe('# demo\n');
  });

  it('稀疏文件形式的 2 GiB 以上 zip 仍能安装', async () => {
    const home = await tempDir();
    const archive = path.join(home, 'large.zip');
    const destination = path.join(home, 'out');
    await writeSparseZip(archive);

    expect((await stat(archive)).size).toBeGreaterThan(2 * 1024 * 1024 * 1024);
    await extractArchive(archive, destination);

    expect(await readFile(path.join(destination, 'demo', 'SKILL.md'), 'utf8')).toBe('# sparse\n');
  });

  it('扫描后源路径被替换也只安装最初打开的同一份 zip', async () => {
    const home = await tempDir();
    const archive = path.join(home, 'replace.zip');
    const destination = path.join(home, 'out');
    await writeFile(archive, makeZip([{ name: 'demo/SKILL.md', contents: '# alpha\n' }]));
    replacement.path = archive;
    replacement.bytes = makeZip([{ name: 'demo/SKILL.md', contents: '# bravo\n' }]);

    await extractArchive(archive, destination);

    expect(await readFile(path.join(destination, 'demo', 'SKILL.md'), 'utf8')).toBe('# alpha\n');
  });

  it('只有显式配置的调用方受解压大小限制，默认仍可读取同一份包', async () => {
    const home = await tempDir();
    const archive = path.join(home, 'bounded.zip');
    const destination = path.join(home, 'bounded');
    await writeFile(archive, makeZip([{ name: 'SKILL.md', contents: '12345' }]));
    await expect(extractArchive(archive, destination, { maxBytes: 4 })).rejects.toThrow();
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    await extractArchive(archive, destination);
    expect(await readFile(path.join(destination, 'SKILL.md'), 'utf8')).toBe('12345');
  });
});
