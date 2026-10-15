import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { calendarTools } from '@/node/control.js';
import { calendarStore } from '@/node/store.js';
const root = fileURLToPath(new URL('../../src/', import.meta.url));
function imports(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return imports(file);
    }
    if (!/\.tsx?$/.test(file)) {
      return [];
    }
    return [...readFileSync(file, 'utf8').matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)].map(
      (match) => match[1]!,
    );
  });
}
it('插件实现不反向依赖宿主或应用，页面不加载 Node 实现', () => {
  expect(
    imports(root).filter((name) =>
      /@topos\/(app|host|cli)(?:\/|$)|topos-app|topos-host/.test(name),
    ),
  ).toEqual([]);
  expect(
    imports(path.join(root, 'surface')).filter(
      (name) => name.startsWith('node:') || name.includes('/node/'),
    ),
  ).toEqual([]);
  const browser = readFileSync(path.join(root, 'browser.ts'), 'utf8');
  expect(
    [...browser.matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)].map((match) => match[1]),
  ).toEqual(['./types.js']);
});
it('模型可见的内置工具描述保持领域中立', () => {
  // 与 plugin-wiki 的领域中立词表逐条同源，只扫本包内置工具说明。
  const words = [
    'nslide',
    'ppt',
    'pptx',
    'ooxml',
    'slide',
    '幻灯',
    '演示文稿',
    '画布',
    'canvas',
    '母版',
    '版式',
    '形状',
    '图表',
    '动画',
    '编辑器',
    'workbuddy',
    'netdrive',
    '小程序',
    'powerpoint',
  ];
  const docs = { read: async () => null, write: async () => undefined };
  const text = calendarTools(calendarStore(docs, 'user'))
    .map((tool) => tool.description)
    .join('\n')
    .toLowerCase();
  expect(words.filter((word) => text.includes(word))).toEqual([]);
});
