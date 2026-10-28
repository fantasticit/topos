import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(process.cwd(), 'src');

function cssFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return cssFiles(path);
    }
    return entry.name.endsWith('.css') ? [path] : [];
  });
}

describe('组件只消费语义颜色', () => {
  it('组件 CSS 没有字面色值', () => {
    const files = cssFiles(root).filter(
      (file) =>
        !file.endsWith('/shared/theme/tokens.css') &&
        !file.endsWith('/shared/theme/palette.generated.css'),
    );
    const violations = files.flatMap((file) => {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
      return /#[0-9a-f]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(\s*\d/iu.test(css) ? [file] : [];
    });
    expect(violations).toEqual([]);
  });
});
