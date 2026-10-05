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
  it('CLI 源码不再解析、分派或静态帮助 artifact/library 命令', async () => {
    const source = await sourceTree(commands);
    for (const forbidden of [
      'artifactCommand',
      'libraryCommand',
      'parseArtifact',
      'parseLibrary',
      "kind: 'artifact'",
      "kind: 'library'",
      'topos artifact list',
      'topos library [--search',
    ]) {
      expect(source).not.toContain(forbidden);
    }
  });

  it('旧命令实现与命令排版文件已经物理删除', async () => {
    await expect(access(path.join(src, 'commands/artifact.ts'))).rejects.toThrow();
    await expect(access(path.join(src, 'commands/artifact-format.ts'))).rejects.toThrow();
  });
});
