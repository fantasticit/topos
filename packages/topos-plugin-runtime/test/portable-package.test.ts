import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPortablePackage } from '@/portable-package.js';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture(change?: (files: Record<string, Uint8Array>) => void) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'portable-extension-'));
  roots.push(root);
  const bytes = strToU8('export const value = 1;');
  const files: Record<string, Uint8Array> = {
    'topos-package.json': strToU8(
      JSON.stringify({
        format: 'topos-plugin',
        version: 1,
        platforms: [process.platform],
        architectures: [process.arch],
        files: [
          {
            path: 'plugin.mjs',
            bytes: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          },
        ],
      }),
    ),
    'payload/plugin.mjs': bytes,
  };
  change?.(files);
  const archive = path.join(root, 'extension.zip');
  await writeFile(archive, zipSync(files));
  return { root, archive, target: path.join(root, 'stage') };
}
describe('版本化便携插件包', () => {
  it('只解压声明并校验的字节，不执行入口', async () => {
    const f = await fixture();
    await extractPortablePackage(f.archive, f.target);
    expect(await readFile(path.join(f.target, 'plugin.mjs'), 'utf8')).toBe(
      'export const value = 1;',
    );
    expect(await readdir(f.target)).toEqual(['plugin.mjs']);
  });
  it.each([
    '../escape',
    '/escape',
    'A:/escape',
    'payload/../escape',
    'payload/CON',
    'payload/a\\b',
  ])('拒绝不安全条目 %s', async (name) => {
    const f = await fixture((files) => {
      files[name] = strToU8('x');
    });
    await expect(extractPortablePackage(f.archive, f.target)).rejects.toThrow();
  });
  it('拒绝内容篡改、未声明文件和错误平台，失败不留下可发现目录', async () => {
    for (const change of [
      (files: Record<string, Uint8Array>) => {
        files['payload/plugin.mjs'] = strToU8('tampered');
      },
      (files: Record<string, Uint8Array>) => {
        files['payload/extra'] = strToU8('extra');
      },
      (files: Record<string, Uint8Array>) => {
        const doc = JSON.parse(new TextDecoder().decode(files['topos-package.json']));
        doc.platforms = ['unsupported'];
        files['topos-package.json'] = strToU8(JSON.stringify(doc));
      },
    ]) {
      const f = await fixture(change);
      await expect(extractPortablePackage(f.archive, f.target)).rejects.toThrow();
      expect(await readdir(f.root)).toEqual(['extension.zip']);
    }
  });
  it('中止时不发布文件', async () => {
    const f = await fixture();
    const abort = new AbortController();
    abort.abort();
    await expect(extractPortablePackage(f.archive, f.target, abort.signal)).rejects.toThrow();
    expect(await readdir(f.root)).toEqual(['extension.zip']);
  });
});
