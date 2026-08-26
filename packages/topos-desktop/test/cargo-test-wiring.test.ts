import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  scripts: Record<string, string | undefined>;
};

describe('桌面测试的资源准备接线', () => {
  it.each(['test', 'test:coverage'])('%s 在调用 Vitest 与 Cargo 前准备 Tauri 资源', (name) => {
    const script = manifest.scripts[name] ?? '';
    const prepareAt = script.indexOf('prepare-bundle.mjs');
    const vitestAt = script.indexOf('vitest run');
    const cargoAt = script.indexOf('cargo test');

    expect({
      已接准备脚本: prepareAt >= 0,
      顺序正确: prepareAt >= 0 && prepareAt < vitestAt && vitestAt < cargoAt,
    }).toEqual({
      已接准备脚本: true,
      顺序正确: true,
    });
  });
});
