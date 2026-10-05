import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const HOST_ROOT = path.join(WORKSPACE_ROOT, 'packages/topos-host');
const HOST_SRC_ROOT = path.join(HOST_ROOT, 'src');
const HOST_CONFIGURATION_FILES = readdirSync(HOST_ROOT)
  .filter(
    (entry) =>
      entry === 'package.json' ||
      entry === 'vitest.config.ts' ||
      /^tsconfig(?:\..+)?\.json$/u.test(entry),
  )
  .map((entry) => path.join(HOST_ROOT, entry));

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }
    return /\.(?:ts|tsx)$/u.test(entry) ? [full] : [];
  });
}

describe('桌面宠物控制面所有权', () => {
  it('Host 不保留插件专用路由、领域方法或实现依赖', () => {
    const forbidden = ['desktop.pet.list', 'listDesktopPets', '@topos/plugin-desktop-pet'];
    const inspectedFiles = [...sourceFiles(HOST_SRC_ROOT), ...HOST_CONFIGURATION_FILES];
    const offenders = inspectedFiles.flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return forbidden
        .filter((symbol) => text.includes(symbol))
        .map((symbol) => `${path.relative(HOST_ROOT, file)}: ${symbol}`);
    });

    expect(offenders).toEqual([]);
    expect(existsSync(path.join(HOST_SRC_ROOT, 'desktop-pet-rpc.ts'))).toBe(false);
  });
});
