import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const moduleDir = path.join(packageRoot, 'src', 'observability');

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listSourceFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

const files = listSourceFiles(moduleDir);
const sources = files.map(
  (file) => [path.relative(packageRoot, file), readFileSync(file, 'utf8')] as const,
);

/** 剥掉注释，避免"注释里提到 node:fs"被误判成依赖。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * 折叠器**零运行时依赖**，这是 `@topos/core/observability` 这个窄入口成立的全部前提
 * （`topos-observability` design D6）。
 *
 * 桌面端跑在 webview 里：没有 `spawn`、没有文件系统。哪天有人为了图方便在折叠里读
 * 一次目录，个人资料页就会在浏览器里白屏，而单元测试在 node 环境下照样全绿——
 * 那正是这条结构审计存在的理由。
 */
describe('observability 零运行时依赖', () => {
  it('模块存在且被完整扫描', () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
  });

  it.each(sources)('%s 不引入任何 node: 内置模块，也不碰 Node 全局', (_file, source) => {
    const code = stripComments(source);

    expect(/from\s+['"]node:/.test(code)).toBe(false);
    expect(/import\s*\(\s*['"]node:/.test(code)).toBe(false);
    expect(/require\s*\(/.test(code)).toBe(false);
    expect(/\bBuffer\b/.test(code)).toBe(false);
    expect(/\bprocess\s*\./.test(code)).toBe(false);
  });

  it.each(sources)('%s 不引入包外的第三方模块', (_file, source) => {
    const code = stripComments(source);
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1] ?? '',
    );

    expect(specifiers.filter((spec) => !spec.startsWith('.'))).toEqual([]);
  });

  it('只有一处**值** import 越出本目录：轮次留痕的码表', () => {
    /*
     * 时间轴只能从轮次留痕来（design D0），所以 `TURN_NOTICE_CODES` 必须真的引进来
     * ——抄一份字面量过去，改码那天两边会悄悄不认。它住的 `loop/types.ts` 自身全是
     * `import type`，编译后一条运行时边都没有，因此这一条不破坏零依赖。
     *
     * 其余越界一律只许 `import type`：类型在编译后整条擦除，运行时没有那条边。
     */
    const outward = sources.flatMap(([file, source]) => {
      const code = stripComments(source);
      return [...code.matchAll(/import\s+(type\s+)?[^;]*?from\s+['"](\.\.[^'"]*)['"]/g)].map(
        (match) => ({ file, typeOnly: match[1] !== undefined, spec: match[2] }),
      );
    });

    /*
     * G2 / U5 再开两条，都指向 `protocol/`（自身零运行时依赖、浏览器可引）：`presented`
     * 的描述符校验必须与封存/转录同一份闭集判据（`extensionDisplayOf`），命名空间判据
     * 必须与平台同一份（`isPluginEventType`）——抄一份字面量过去，改一处另一处悄悄不认。
     * G5 的计量归属同样只认插件命名空间（`metrics.ts` 引同一份判据与前缀），第二条指向它。
     */
    expect(
      outward
        .filter((entry) => !entry.typeOnly)
        .map((entry) => entry.spec)
        .sort(),
    ).toEqual([
      '../loop/types.js',
      '../loop/types.js',
      '../protocol/plugin-event.js',
      '../protocol/plugin-event.js',
      '../protocol/projection-materialization.js',
    ]);
  });
});
