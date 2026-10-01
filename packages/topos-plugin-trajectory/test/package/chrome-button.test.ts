import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const surfaceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/surface');

function tsxFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...tsxFiles(full));
    } else if (entry.name.endsWith('.tsx')) {
      files.push(full);
    }
  }
  return files;
}

describe('轨迹插件界面控件', () => {
  it('界面源码不手写原生 button', () => {
    for (const file of tsxFiles(surfaceDir)) {
      const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(source.includes('<button'), file).toBe(false);
    }
  });
});
