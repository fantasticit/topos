import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
const expected = { 'CollaborationPanel.tsx': 1, 'AssetPreview.tsx': 1, 'ExecutionCard.tsx': 1 };
describe('插件正文可选择复制', () => {
  for (const [file, count] of Object.entries(expected)) {
    it(file, () => {
      const source = readFileSync(path.resolve(__dirname, '../../src/ui', file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');
      expect(source.split('data-selectable').length - 1).toBe(count);
    });
  }
});
