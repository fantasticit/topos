import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
const configurationFiles = readdirSync(packageRoot)
  .filter(
    (entry) =>
      entry === 'package.json' ||
      entry === 'vitest.config.ts' ||
      /^tsconfig(?:\..+)?\.json$/u.test(entry),
  )
  .map((entry) => path.join(packageRoot, entry));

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
    const inspectedFiles = [...sourceFiles(srcRoot), ...configurationFiles];
    const offenders = inspectedFiles.flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return forbidden
        .filter((symbol) => text.includes(symbol))
        .map((symbol) => `${path.relative(packageRoot, file)}: ${symbol}`);
    });

    expect(offenders).toEqual([]);
    expect(existsSync(path.join(srcRoot, 'desktop-pet-rpc.ts'))).toBe(false);
  });
});
