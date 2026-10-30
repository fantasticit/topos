/**
 * 浏览器验收的轨迹嵌入产物按**输入内容哈希**复用：同一棵源码树、输入没变，第二次推送
 * 不再重编一遍界面；输入变了、产物缺了或被改了，照旧重编。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { prepareTrajectoryBundle } from './prepare-trajectory-browser';

let cacheRoot: string;
let input: string;
let builds: number;

const prepare = (force = false) =>
  prepareTrajectoryBundle({
    cacheRoot,
    force,
    inputs: async () => input,
    build: async (outDir: string) => {
      builds += 1;
      await mkdir(outDir, { recursive: true });
      writeFileSync(path.join(outDir, 'embedded.js'), `mountPluginSurface ${String(builds)}`);
    },
  });

beforeEach(() => {
  cacheRoot = mkdtempSync(path.join(tmpdir(), 'trajectory-cache-'));
  input = 'v1';
  builds = 0;
});

afterEach(() => {
  rmSync(cacheRoot, { recursive: true, force: true });
});

describe('轨迹嵌入产物的复用', () => {
  it('输入未变时第二次直接复用上次的产物目录', async () => {
    const first = await prepare();
    const second = await prepare();

    expect({ builds, same: first === second }).toEqual({ builds: 1, same: true });
  });

  it('输入变了就重编', async () => {
    await prepare();
    input = 'v2';
    await prepare();

    expect(builds).toBe(2);
  });

  it('产物被删或被改都重编', async () => {
    const directory = await prepare();
    rmSync(path.join(directory, 'embedded.js'));
    await prepare();
    writeFileSync(path.join(directory, 'embedded.js'), 'tampered');
    await prepare();

    expect(builds).toBe(3);
  });

  it('强制重建时不看戳', async () => {
    await prepare();
    await prepare(true);

    expect(builds).toBe(2);
  });
});
