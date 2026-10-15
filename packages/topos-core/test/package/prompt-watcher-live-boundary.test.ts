import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface Manifest {
  readonly scripts?: Readonly<Record<string, string>>;
}

const manifest = JSON.parse(
  readFileSync(path.join(packageRoot, 'package.json'), 'utf8'),
) as Manifest;

describe('真实提示词监听只在显式 live 门禁运行', () => {
  it('默认 Vitest 排除 live 目录，同时保留单 worker 的显式入口', () => {
    const baseConfig = readFileSync(path.join(packageRoot, 'vitest.config.ts'), 'utf8');
    const liveConfig = path.join(packageRoot, 'vitest.live.config.ts');
    const liveTest = path.join(packageRoot, 'test/live/node-prompt-watcher.live.test.ts');

    expect(baseConfig).toMatch(/exclude:\s*\[['"]test\/live\/\*\*['"]\]/u);
    expect(existsSync(liveConfig)).toBe(true);
    expect(existsSync(liveTest)).toBe(true);
    const liveConfigSource = readFileSync(liveConfig, 'utf8');
    expect(liveConfigSource).toMatch(
      /include:\s*\[['"]test\/live\/node-prompt-watcher\.live\.test\.ts['"]\]/u,
    );
    expect(liveConfigSource).toMatch(/environment:\s*['"]node['"]/u);
    expect(manifest.scripts?.['test:live:prompt-watcher']).toBe(
      'vitest run --config vitest.live.config.ts --minWorkers=1 --maxWorkers=1',
    );
  });
});
