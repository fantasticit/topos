import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  cachedStep,
  gitVisibleFiles,
  hashFileList,
  workspaceClosure,
  workspaceGraph,
} from './build-fingerprint.mjs';

let repo: string;
let builds: number;

function write(relative: string, content: string): void {
  const file = path.join(repo, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** 一次「构建」：把源码抄进 dist，并记一笔次数。 */
function step(force = false) {
  return cachedStep({
    name: '夹具',
    stampFile: path.join(repo, '.stamps', 'demo.json'),
    inputs: async () =>
      hashFileList(repo, gitVisibleFiles(repo, ['packages/demo', 'pnpm-lock.yaml'])),
    outputs: () => [path.join(repo, 'packages/demo/dist')],
    build: () => {
      builds += 1;
      write('packages/demo/dist/index.js', `built ${String(builds)}`);
    },
    force,
    log: () => undefined,
  });
}

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), 'topos-fingerprint-'));
  builds = 0;
  execFileSync('git', ['init', '-q'], { cwd: repo });
  write('.gitignore', 'dist/\n.stamps/\n');
  write('pnpm-lock.yaml', 'lockfileVersion: 9\n');
  write('packages/demo/package.json', '{"name":"demo"}\n');
  write('packages/demo/src/index.ts', 'export const a = 1;\n');
  execFileSync('git', ['add', '-A'], { cwd: repo });
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe('按输入内容哈希跳过构建', () => {
  test('输入与产物都没变时第二次跳过构建', async () => {
    await step();
    const second = await step();

    expect({ builds, reused: second.reused }).toEqual({ builds: 1, reused: true });
  });

  test('改一个源文件后重建', async () => {
    await step();
    write('packages/demo/src/index.ts', 'export const a = 2;\n');
    await step();

    expect(builds).toBe(2);
  });

  test('新增一个未跟踪的源文件也算输入变化', async () => {
    await step();
    write('packages/demo/src/extra.ts', 'export {};\n');
    await step();

    expect(builds).toBe(2);
  });

  test('改锁文件后重建', async () => {
    await step();
    write('pnpm-lock.yaml', 'lockfileVersion: 9\n# changed\n');
    await step();

    expect(builds).toBe(2);
  });

  test('产物被删后重建', async () => {
    await step();
    rmSync(path.join(repo, 'packages/demo/dist'), { recursive: true, force: true });
    await step();

    expect(builds).toBe(2);
  });

  test('产物被手改后重建', async () => {
    await step();
    write('packages/demo/dist/index.js', 'tampered');
    await step();

    expect(builds).toBe(2);
  });

  test('强制重建时不看戳', async () => {
    await step();
    await step(true);

    expect(builds).toBe(2);
  });

  test('输入算不出来（不在 git 仓库里）时一律重建且不写戳', async () => {
    rmSync(path.join(repo, '.git'), { recursive: true, force: true });
    await step();
    const second = await step();

    expect({ builds, reused: second.reused }).toEqual({ builds: 2, reused: false });
  });

  test('构建失败时不留下可复用的戳', async () => {
    await step();
    write('packages/demo/src/index.ts', 'export const a = 3;\n');
    await expect(
      cachedStep({
        name: '夹具',
        stampFile: path.join(repo, '.stamps', 'demo.json'),
        inputs: async () => hashFileList(repo, gitVisibleFiles(repo, ['packages/demo'])),
        outputs: () => [path.join(repo, 'packages/demo/dist')],
        build: () => {
          throw new Error('tsc 失败');
        },
        log: () => undefined,
      }),
    ).rejects.toThrow('tsc');
    write('packages/demo/src/index.ts', 'export const a = 1;\n');
    await step();

    expect(builds).toBe(2);
  });
});

describe('工作区依赖闭包', () => {
  test('沿四类依赖里的 workspace 范围走，与 pnpm 的 `<根>...` 同口径', () => {
    write('packages/a/package.json', '{"name":"a","dependencies":{"b":"workspace:*"}}');
    write('packages/b/package.json', '{"name":"b","devDependencies":{"c":"workspace:*"}}');
    write('packages/c/package.json', '{"name":"c","dependencies":{"left-pad":"^1.0.0"}}');
    write('packages/d/package.json', '{"name":"d"}');

    expect(workspaceClosure(workspaceGraph(repo), ['a'])).toEqual(['a', 'b', 'c']);
  });
});
