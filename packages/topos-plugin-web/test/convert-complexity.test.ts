import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';

import domino from '@mixmark-io/domino';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const filename = require.resolve('turndown');

type Converter = new () => { turndown: (root: Node) => string };

function converterWithJoinReadCounter(): { Converter: Converter; readChars: () => number } {
  const source = readFileSync(filename, 'utf8');
  const needle = 'function join(output, replacement) {';
  expect(source.split(needle)).toHaveLength(2);
  const instrumented = source.replace(
    needle,
    `${needle}\n  module.exports.joinReadChars += output.length;`,
  );
  const loaded = new Module(filename);
  loaded.filename = filename;
  loaded.paths = createRequire(filename).resolve.paths('@mixmark-io/domino') ?? [];
  (loaded as Module & { _compile(source: string, path: string): void })._compile(
    instrumented,
    filename,
  );
  const Converter = loaded.exports as Converter & { joinReadChars: number };
  Converter.joinReadChars = 0;
  return { Converter, readChars: () => Converter.joinReadChars };
}

describe('Turndown 平级节点累积量', () => {
  it('四种结构都不反复把整段累计正文送入 join', () => {
    const shapes = [
      `<ul>${'<li>x</li>'.repeat(512)}</ul>`,
      '<p>x</p>'.repeat(512),
      '<p><b>x</b></p>'.repeat(512),
      '<div>x</div>'.repeat(512),
    ];
    for (const html of shapes) {
      const { Converter, readChars } = converterWithJoinReadCounter();
      const root = domino.createDocument(html).body as unknown as Node;
      expect(new Converter().turndown(root).length).toBeGreaterThan(0);
      // 原版 join 在每一步读取累计结果，读入总量随节点数平方增长。
      expect(readChars()).toBeLessThan(html.length * 10);
    }
  });
});
