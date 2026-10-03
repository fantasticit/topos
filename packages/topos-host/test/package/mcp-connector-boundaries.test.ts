import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('Host 源码不再拥有 MCP 连接器、控制面或会话实现', () => {
  const root = fileURLToPath(new URL('../../src', import.meta.url));
  const files = sourceFiles(root);
  const source = files.map((file) => readFileSync(file, 'utf8')).join('\n');
  expect(source).not.toMatch(/@topos\/plugin-mcp|mcpConnectors|\bMCP\b|\bmcp\b/u);
});

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(target);
    }
    return entry.name.endsWith('.ts') ? [target] : [];
  });
}
