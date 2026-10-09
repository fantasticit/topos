import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const src = path.join(process.cwd(), 'src');
const commands = path.join(src, 'commands');

async function sourceTree(dir = src): Promise<string> {
  const texts: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      texts.push(await sourceTree(target));
    } else if (/\.tsx?$/u.test(entry.name)) {
      texts.push(await readFile(target, 'utf8'));
    }
  }
  return texts.join('\n');
}

describe('Artifact CLI 所有权', () => {
  /*
   * owner 的命令名本身（以及 `kind: '<命令名>'`、帮助行里的 `topos <命令名>`）在整个
   * CLI 包里根本不许出现，由验收包的平台零侵入门禁统一守；这里只剩那几个不与
   * 命令名同形的旧实现符号。
   */
  it('CLI 源码不再解析、分派或静态帮助产物 / 资料库命令', async () => {
    const source = await sourceTree(commands);
    for (const forbidden of [
      'artifactCommand',
      'libraryCommand',
      'parseArtifact',
      'parseLibrary',
    ]) {
      expect(source).not.toContain(forbidden);
    }
  });

  it('旧命令实现与命令排版文件已经物理删除', async () => {
    await expect(access(path.join(src, 'commands/artifact-format.ts'))).rejects.toThrow();
  });
});
