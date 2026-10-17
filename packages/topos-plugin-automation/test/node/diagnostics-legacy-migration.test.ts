import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { migrateLegacyDirectory } from '@/node/diagnostics-legacy-migration.js';

const MARKER = '.migrated.json';
let base = '';
const legacyDir = (): string => path.join(base, 'legacy');
const targetDir = (): string => path.join(base, 'target');
const run = (io?: Parameters<typeof migrateLegacyDirectory>[0]['fs']) =>
  migrateLegacyDirectory({
    legacyDir: legacyDir(),
    targetDir: targetDir(),
    markerName: MARKER,
    ...(io === undefined ? {} : { fs: io }),
  });

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'topos-legacy-dir-'));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

function seed(root: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
}

describe('旧落点一次性搬家', () => {
  it('把旧条目搬到新落点、留下标记、删掉搬空的旧目录', () => {
    seed(legacyDir(), { 'a/x.txt': 'A', 'b.txt': 'B' });

    const outcome = run();

    expect(outcome).toMatchObject({ state: 'done', moved: ['a', 'b.txt'], kept: [] });
    expect(fs.readFileSync(path.join(targetDir(), 'a', 'x.txt'), 'utf8')).toBe('A');
    expect(fs.existsSync(path.join(targetDir(), MARKER))).toBe(true);
    expect(fs.existsSync(legacyDir())).toBe(false);
  });

  it('新旧并存时以新为准：同名条目不覆盖，旧的原样留在旧目录', () => {
    seed(legacyDir(), { 'same/v.txt': 'OLD', 'only-old.txt': 'O' });
    seed(targetDir(), { 'same/v.txt': 'NEW' });

    const outcome = run();

    expect(outcome).toMatchObject({ state: 'done', moved: ['only-old.txt'], kept: ['same'] });
    expect(fs.readFileSync(path.join(targetDir(), 'same', 'v.txt'), 'utf8')).toBe('NEW');
    expect(fs.readFileSync(path.join(legacyDir(), 'same', 'v.txt'), 'utf8')).toBe('OLD');
  });

  it('某条搬不动：不丢数据、不写标记，下次访问整体重试并补齐', () => {
    seed(legacyDir(), { 'a.txt': 'A', 'b.txt': 'B' });
    const failing = {
      ...fs,
      renameSync: (from: fs.PathLike, to: fs.PathLike) => {
        if (String(from).endsWith('b.txt')) {
          throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        }
        fs.renameSync(from, to);
      },
    };

    const first = run(failing);

    expect(first).toMatchObject({ state: 'partial', moved: ['a.txt'], failed: ['b.txt'] });
    expect(fs.readFileSync(path.join(legacyDir(), 'b.txt'), 'utf8')).toBe('B');
    expect(fs.existsSync(path.join(targetDir(), MARKER))).toBe(false);

    const second = run();

    expect(second).toMatchObject({ state: 'done', moved: ['b.txt'] });
    expect(fs.readFileSync(path.join(targetDir(), 'b.txt'), 'utf8')).toBe('B');
    expect(fs.readFileSync(path.join(targetDir(), 'a.txt'), 'utf8')).toBe('A');
  });

  it('空的旧目录：视为搬完，目录被清掉，不报错', () => {
    fs.mkdirSync(legacyDir(), { recursive: true });

    expect(run()).toMatchObject({ state: 'done', moved: [], kept: [] });
    expect(fs.existsSync(legacyDir())).toBe(false);
    expect(fs.existsSync(path.join(targetDir(), MARKER))).toBe(true);
  });

  it('没有旧目录：什么都不做，也不凭空建出新目录', () => {
    expect(run()).toEqual({ state: 'none' });
    expect(fs.existsSync(targetDir())).toBe(false);
  });

  it('有标记之后不再碰旧目录，哪怕旧目录里后来又出现了东西', () => {
    seed(legacyDir(), { 'a.txt': 'A' });
    run();
    seed(legacyDir(), { 'late.txt': 'L' });

    expect(run()).toEqual({ state: 'already' });
    expect(fs.existsSync(path.join(legacyDir(), 'late.txt'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir(), 'late.txt'))).toBe(false);
  });

  it('点号开头的条目是上一代的过程产物，不搬', () => {
    seed(legacyDir(), { '.staging-1/x': 'S', 'real.txt': 'R' });

    expect(run()).toMatchObject({ state: 'done', moved: ['real.txt'] });
    expect(fs.existsSync(path.join(targetDir(), '.staging-1'))).toBe(false);
    expect(fs.existsSync(path.join(legacyDir(), '.staging-1', 'x'))).toBe(true);
  });
});
