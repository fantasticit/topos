import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// 测试与类型检查共用已声明依赖的公开入口映射，避免维护两份源码别名。
const config = JSON.parse(readFileSync(new URL('./tsconfig.json', import.meta.url), 'utf8')) as {
  compilerOptions: { paths: Record<string, string[]> };
};
const alias = Object.fromEntries(
  Object.entries(config.compilerOptions.paths)
    .sort(([a], [b]) => b.length - a.length)
    .map(([key, values]) => [
      key.replace(/\/\*$/u, ''),
      path.resolve(__dirname, values[0]!.replace(/\/\*$/u, '')),
    ]),
);
export default defineConfig({
  resolve: { alias },
  test: { include: ['test/**/*.test.ts', 'test/**/*.test.tsx'], environment: 'node' },
});
