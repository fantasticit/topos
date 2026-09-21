import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const vendorRoot = path.join(packageRoot, 'src/shared/theme/vendor/hyalite-0.5.0');

describe('内置折射引擎', () => {
  it('冻结源码带版本、版权与许可证，分发时不依赖外部包', () => {
    const source = readFileSync(path.join(vendorRoot, 'hyalite.min.ts'), 'utf8');
    const license = readFileSync(path.join(vendorRoot, 'LICENSE'), 'utf8');

    expect(source).toContain('Hyalite v0.5.0');
    expect(source).toContain('Copyright (c) 2026 VII-Cae');
    expect(license).toContain('MIT License');
    expect(license).toContain('Copyright (c) 2026 VII-Cae');
  });

  it('运行时只从仓内副本装载折射引擎', () => {
    const runtime = readFileSync(
      path.join(packageRoot, 'src/shared/theme/glass-runtime.ts'),
      'utf8',
    );

    expect(runtime).toContain("import('./vendor/hyalite-0.5.0/hyalite.min.js')");
    expect(runtime).not.toContain("import('hyalite')");
  });

  it('冻结副本执行后注册与原版本一致的浏览器 API', async () => {
    await import('@/shared/theme/vendor/hyalite-0.5.0/hyalite.min.js');
    const engine = (window as unknown as { readonly Hyalite?: { readonly version: string } })
      .Hyalite;

    expect(engine?.version).toBe('0.5.0');
  });
});
