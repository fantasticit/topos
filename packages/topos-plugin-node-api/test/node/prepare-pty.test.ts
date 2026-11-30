import { execFile } from 'node:child_process';
import {
  access,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it.skipIf(process.platform === 'win32')(
  '安装准备与构建复用的脚本修复真实 0644，且不更改组件内容',
  async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-prepare-pty-'));
    roots.push(root);
    const scripts = path.join(root, 'scripts');
    const dependency = path.join(root, 'node_modules/node-pty');
    await mkdir(scripts, { recursive: true });
    await mkdir(dependency, { recursive: true });
    await writeFile(path.join(dependency, 'package.json'), '{"name":"node-pty"}');
    const script = path.join(scripts, 'prepare-pty.mjs');
    await copyFile(new URL('../../scripts/prepare-pty.mjs', import.meta.url), script);
    const helpers = [];
    for (const folder of [
      'build/Release',
      'build/Debug',
      `prebuilds/${process.platform}-${process.arch}`,
    ]) {
      const directory = path.join(dependency, folder);
      await mkdir(directory, { recursive: true });
      const helper = path.join(directory, 'spawn-helper');
      await writeFile(helper, 'component-bytes');
      await chmod(helper, 0o644);
      helpers.push(helper);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      await promisify(execFile)(process.execPath, [script]);
      for (const helper of helpers) {
        await access(helper, 1);
        expect((await stat(helper)).mode & 0o777).toBe(0o755);
        expect(await readFile(helper, 'utf8')).toBe('component-bytes');
      }
    }
    await rm(path.join(dependency, 'build'), { recursive: true });
    await promisify(execFile)(process.execPath, [script]);
  },
);
