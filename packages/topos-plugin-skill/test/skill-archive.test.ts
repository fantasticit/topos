/**
 * **解压是一条外来字节直接决定落盘路径的路。**
 *
 * 用户在界面上传一个 zip / tar.gz，包里每一项的路径都是**包作者写的**。
 * 只要有一项写成 `../../.ssh/authorized_keys`，"解压到技能目录"就成了
 * "往任意位置写文件"——这就是 Zip Slip，二十年来反复出现的同一个洞。
 *
 * 因此判据不落在"抛没抛"，落在**目标目录之外的盘上有没有多出东西**。
 */
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { extractArchive, isArchiveFile } from '@/archive';

import { makeTar, makeTarGz, makeZip, makeZip64 } from './support/archive';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-archive-'));
  dirs.push(made);
  return made;
}

async function archiveOf(name: string, bytes: Buffer): Promise<string> {
  const target = path.join(await tempDir(), name);
  await writeFile(target, bytes);
  return target;
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

const SKILL = [
  { name: 'demo/SKILL.md', contents: '# demo\n见 references/guide.md\n' },
  { name: 'demo/references/guide.md', contents: '细则正文\n' },
];

describe('认得出是不是压缩包', () => {
  it('按扩展名认 zip / tar.gz / tgz / tar，其余一律不是', () => {
    expect(isArchiveFile('a.zip')).toBe(true);
    expect(isArchiveFile('a.tar.gz')).toBe(true);
    expect(isArchiveFile('a.tgz')).toBe(true);
    expect(isArchiveFile('a.tar')).toBe(true);
    expect(isArchiveFile('SKILL.md')).toBe(false);
    expect(isArchiveFile('a.rar')).toBe(false);
  });
});

describe('解压出来的东西是原样', () => {
  it('tar.gz：子目录与内容都在', async () => {
    const archive = await archiveOf('demo.tar.gz', makeTarGz(SKILL));
    const dest = await tempDir();

    await extractArchive(archive, dest);

    expect(await readFile(path.join(dest, 'demo', 'SKILL.md'), 'utf8')).toContain('# demo');
    expect(await readFile(path.join(dest, 'demo', 'references', 'guide.md'), 'utf8')).toBe(
      '细则正文\n',
    );
  });

  it('不带 gzip 的裸 tar 也认', async () => {
    const archive = await archiveOf('demo.tar', makeTar(SKILL));
    const dest = await tempDir();

    await extractArchive(archive, dest);

    expect(await readFile(path.join(dest, 'demo', 'SKILL.md'), 'utf8')).toContain('# demo');
  });

  it('zip：存储与 deflate 两种方法都解得开', async () => {
    const stored = await archiveOf('s.zip', makeZip(SKILL));
    const deflated = await archiveOf('d.zip', makeZip(SKILL, { deflate: true }));
    const one = await tempDir();
    const two = await tempDir();

    await extractArchive(stored, one);
    await extractArchive(deflated, two);

    expect(await readFile(path.join(one, 'demo', 'references', 'guide.md'), 'utf8')).toBe(
      '细则正文\n',
    );
    expect(await readFile(path.join(two, 'demo', 'references', 'guide.md'), 'utf8')).toBe(
      '细则正文\n',
    );
  });

  it('zip64 的目录、长度与偏移字段也能解开', async () => {
    const archive = await archiveOf(
      'demo.zip',
      makeZip64({ name: 'demo/SKILL.md', contents: '# zip64\n' }),
    );
    const dest = await tempDir();

    await extractArchive(archive, dest);

    expect(await readFile(path.join(dest, 'demo', 'SKILL.md'), 'utf8')).toBe('# zip64\n');
  });

  it('包里的空目录项不会让解压失败', async () => {
    const archive = await archiveOf(
      'demo.tar.gz',
      makeTarGz([{ name: 'demo/', typeflag: '5' }, ...SKILL]),
    );
    const dest = await tempDir();

    await extractArchive(archive, dest);

    expect(await readFile(path.join(dest, 'demo', 'SKILL.md'), 'utf8')).toContain('# demo');
  });
});

/**
 * 目标目录一律是**本用例私有的**父目录下的一层（`<私有目录>/out`）。
 *
 * 不能把 `mkdtemp` 出来的目录直接当目标：那样"目录之外"就是整个系统临时目录，
 * 而它是共享的——上一次跑漏出去的 `evil.txt` 会让下一次跑的断言在没有任何缺陷时变红，
 * 而这个假红出现在**安全用例**上，代价是有人去放宽它。
 */
async function destination(): Promise<{ dest: string; outside: string }> {
  const home = await tempDir();
  return { dest: path.join(home, 'out'), outside: path.join(home, 'evil.txt') };
}

describe('路径穿越', () => {
  it('tar 里的 `../` 逃不出目标目录，且外面一个字节都没多出来', async () => {
    const { dest, outside } = await destination();
    const archive = await archiveOf(
      'evil.tar.gz',
      makeTarGz([{ name: '../evil.txt', contents: '被写出去了\n' }]),
    );

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(outside)).toBe(false);
  });

  it('zip 里的 `../` 同样逃不出去', async () => {
    const { dest, outside } = await destination();
    const archive = await archiveOf(
      'evil.zip',
      makeZip([{ name: '../evil.txt', contents: '被写出去了\n' }]),
    );

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(outside)).toBe(false);
  });

  it('绝对路径的项一律拒掉', async () => {
    const { dest } = await destination();
    const outside = path.join(await tempDir(), 'abs.txt');
    const archive = await archiveOf(
      'abs.tar.gz',
      makeTarGz([{ name: outside, contents: '绝对路径\n' }]),
    );

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(outside)).toBe(false);
  });

  it('嵌在中间的 `..`（`a/../../b`）也算穿越——只看开头挡不住它', async () => {
    const { dest } = await destination();
    // `demo/../..` 相对 `<私有目录>/out` 正好退到私有目录本身——仍是本用例造出来的地方。
    const outside = path.join(path.dirname(dest), 'evil2.txt');
    const archive = await archiveOf(
      'evil2.tar.gz',
      makeTarGz([{ name: 'demo/../../evil2.txt', contents: '被写出去了\n' }]),
    );

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(outside)).toBe(false);
  });

  it('软链项一律拒掉：它是把后续写入引到目录外的第二条路', async () => {
    const { dest } = await destination();
    const escapeTo = await tempDir();
    const archive = await archiveOf(
      'link.tar.gz',
      makeTarGz([
        { name: 'demo/escape', typeflag: '2', linkname: escapeTo },
        { name: 'demo/escape/evil.txt', contents: '顺着软链写出去\n' },
      ]),
    );

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(path.join(escapeTo, 'evil.txt'))).toBe(false);
  });

  it('穿越的那一项在整包里排在最后，前面的也不许留在盘上', async () => {
    const { dest } = await destination();
    const archive = await archiveOf(
      'mixed.tar.gz',
      makeTarGz([...SKILL, { name: '../evil3.txt', contents: 'x\n' }]),
    );

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(path.join(path.dirname(dest), 'evil3.txt'))).toBe(false);
    expect(await exists(path.join(dest, 'demo', 'SKILL.md'))).toBe(false);
  });
});

describe('说不清的包要响亮地失败', () => {
  it('既不是 zip 也不是 tar 的字节，报错而不是解出一个空目录', async () => {
    const archive = await archiveOf('fake.zip', Buffer.from('这不是压缩包'));
    const dest = await tempDir();

    await expect(extractArchive(archive, dest)).rejects.toThrow();
  });

  it('文件数量超过边界时仍拒绝，并清空已经写入的内容', async () => {
    const archive = await archiveOf(
      'too-many.tar',
      makeTar([
        { name: 'demo/SKILL.md', contents: '# demo\n' },
        { name: 'demo/reference.md', contents: 'reference\n' },
      ]),
    );
    const dest = await tempDir();

    await expect(extractArchive(archive, dest, { maxEntries: 1 })).rejects.toThrow();

    expect(await exists(path.join(dest, 'demo', 'SKILL.md'))).toBe(false);
  });

  it('tar 正文完整但 gzip 尾部被截断时仍算失败', async () => {
    const complete = makeTarGz(SKILL);
    const archive = await archiveOf('truncated.tar.gz', complete.subarray(0, complete.length - 8));
    const dest = await tempDir();

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(path.join(dest, 'demo', 'SKILL.md'))).toBe(false);
  });

  it('tar 正文完整但 gzip 尾部校验和损坏时仍算失败', async () => {
    const corrupted = makeTarGz(SKILL);
    corrupted[corrupted.length - 8] = (corrupted[corrupted.length - 8] ?? 0) ^ 0xff;
    const archive = await archiveOf('corrupt.tar.gz', corrupted);
    const dest = await tempDir();

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(path.join(dest, 'demo', 'SKILL.md'))).toBe(false);
  });

  it('zip 文件内容被改写但长度不变时按校验和拒绝', async () => {
    const bytes = makeZip([{ name: 'demo/SKILL.md', contents: '# safe\n' }]);
    const dataAt = 30 + Buffer.byteLength('demo/SKILL.md');
    bytes[dataAt] = (bytes[dataAt] ?? 0) ^ 0xff;
    const archive = await archiveOf('corrupt.zip', bytes);
    const dest = await tempDir();

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(path.join(dest, 'demo', 'SKILL.md'))).toBe(false);
  });

  it('声明为 deflate 却没有结束块的空文件按损坏包拒绝', async () => {
    const bytes = makeZip([{ name: 'demo/empty.txt', contents: '' }]);
    const directoryAt = bytes.readUInt32LE(bytes.length - 6);
    bytes.writeUInt16LE(8, 8);
    bytes.writeUInt16LE(8, directoryAt + 10);
    const archive = await archiveOf('broken-empty.zip', bytes);
    const dest = await tempDir();

    await expect(extractArchive(archive, dest)).rejects.toThrow();

    expect(await exists(path.join(dest, 'demo', 'empty.txt'))).toBe(false);
  });
});
