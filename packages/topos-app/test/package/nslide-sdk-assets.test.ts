import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const sdkEntry = path.join(path.dirname(require.resolve('@nslide/sdk-react')), 'index.js');
const sdkRoot = path.dirname(sdkEntry);

describe('nslide SDK 制品', () => {
  it('公开样式入口，不要求消费方越过包边界读取制品目录', () => {
    const styleEntry = require.resolve('@nslide/sdk-react/style.css');

    expect(path.basename(styleEntry)).toBe('style.css');
    expect(existsSync(styleEntry)).toBe(true);
  });

  it('Worker 使用包内相对地址，且目标文件随包分发', () => {
    const source = readFileSync(sdkEntry, 'utf8');
    const relativeAsset = source.match(/["'](assets\/png-zip-worker-[^"']+\.js)["']/u)?.[1];

    expect(source).not.toMatch(/["']\/assets\/png-zip-worker-/u);
    expect(relativeAsset, 'SDK 应当引用随包分发的 Worker').toBeTypeOf('string');
    expect(existsSync(path.join(path.dirname(sdkEntry), relativeAsset ?? ''))).toBe(true);
  });

  it('发布制品不携带本机绝对路径或 JavaScript sourcemap', () => {
    const files = readdirSync(sdkRoot, { recursive: true }) as string[];
    expect(files.filter((file) => file.endsWith('.js.map'))).toEqual([]);
    const leakedPaths = files
      .filter((file) => /\.(?:js|cjs|css|json|map)$/u.test(file))
      .filter((file) =>
        /\/(?:Users|private\/tmp)\//u.test(readFileSync(path.join(sdkRoot, file), 'utf8')),
      );
    expect(leakedPaths).toEqual([]);
  });
});
