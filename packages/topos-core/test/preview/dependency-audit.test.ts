/**
 * 依赖审计：**核心不含任何具体格式的渲染依赖**（design D9，tasks 7.4）。
 *
 * 用断言而不是口头约定，理由和禁编排框架那条一模一样：这类依赖从来不是"决定引入"
 * 的，而是某次为了让一个预览"先能看"顺手 `pnpm add` 进来的。等到它进了 dependencies，
 * 核心就已经认识 PDF 了，而 D9 的接缝也就只剩一个名字。
 *
 * 三道口径，从窄到宽：
 *  1. 清单里没有任何渲染库（点名 + 前缀）；
 *  2. `src/` 的**裸名 import** 只允许模型 SDK 与落盘锁（其余必须是 `node:` 内置或相对路径）——
 *     这一条比点名更强：将来出现一个谁都没听过的渲染库，它照样进不来；
 *  3. `src/preview/` 连 `node:` 内置都不碰：预览是纯调度，碰不到盘也起不了进程。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');

const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

/**
 * 渲染 / 格式解析库的黑名单。
 *
 * 覆盖 design D9 点到的每一类：文档（PDF / Office）、图像、表格、标记语言、
 * 以及"整个浏览器"这种终极渲染依赖。前缀条目以 `/` 结尾，用来罩住同族 scope 包。
 */
const RENDER_LIBS = [
  'pdfjs-dist',
  'pdf-lib',
  'pdf-parse',
  'pdfkit',
  'mupdf',
  'sharp',
  'jimp',
  'canvas',
  '@napi-rs/canvas',
  'image-size',
  'gm',
  'imagemagick',
  'puppeteer',
  'puppeteer-core',
  'playwright',
  'playwright-core',
  'jsdom',
  'cheerio',
  'marked',
  'markdown-it',
  'remark',
  'rehype',
  'highlight.js',
  'shiki',
  'prismjs',
  'xlsx',
  'exceljs',
  'node-xlsx',
  'mammoth',
  'docx',
  'pptxgenjs',
  'jszip',
  'adm-zip',
  'fast-xml-parser',
  'papaparse',
  'ffmpeg-static',
  'fluent-ffmpeg',
  '@napi-rs/',
  '@resvg/',
  '@pdf-lib/',
];

const declared = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
  ...Object.keys(manifest.devDependencies ?? {}),
];

const isRenderLib = (name: string): boolean =>
  RENDER_LIBS.some((banned) => (banned.endsWith('/') ? name.startsWith(banned) : name === banned));

async function listSourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return listSourceFiles(full);
      }
      return entry.name.endsWith('.ts') ? [full] : [];
    }),
  );
  return files.flat();
}

/** 剥掉注释：注释里提到 `pdfjs-dist` 不是依赖，把它算进来只会逼人把话说得含糊。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** 取一个文件里全部 import / export 的模块说明符（含动态 import）。 */
function specifiersOf(source: string): string[] {
  const code = stripComments(source);
  return [
    ...[...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? ''),
    ...[...code.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1] ?? ''),
    ...[...code.matchAll(/require\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1] ?? ''),
  ];
}

const sourceFiles = await listSourceFiles(srcRoot);
const sources = await Promise.all(
  sourceFiles.map(
    async (file) =>
      [path.relative(srcRoot, file).replaceAll('\\', '/'), await readFile(file, 'utf8')] as const,
  ),
);

/** 裸名 import 的完整白名单。与依赖黑名单那条同一个口径：整体相等，不是"别太多就行"。 */
const BARE_IMPORT_ALLOWLIST = ['openai', 'proper-lockfile'];

describe('核心不含具体格式的渲染依赖', () => {
  it('包清单里一个渲染 / 格式解析库都没有（运行时、对等、开发依赖一起看）', () => {
    expect(declared.filter(isRenderLib)).toEqual([]);
  });

  it('黑名单本身有效：点名与 scope 前缀都能命中，且不误伤正常包', () => {
    expect(isRenderLib('pdfjs-dist')).toBe(true);
    expect(isRenderLib('@napi-rs/canvas')).toBe(true);
    expect(isRenderLib('sharpen-utils')).toBe(false);
    expect(isRenderLib('openai')).toBe(false);
  });

  it('src/ 的裸名 import 只有模型 SDK 与落盘锁——没听过的渲染库照样进不来', () => {
    const bare = new Set<string>();
    for (const [, source] of sources) {
      for (const specifier of specifiersOf(source)) {
        if (!specifier.startsWith('.') && !specifier.startsWith('node:')) {
          bare.add(
            specifier
              .split('/')
              .slice(0, specifier.startsWith('@') ? 2 : 1)
              .join('/'),
          );
        }
      }
    }

    expect([...bare].sort()).toEqual([...BARE_IMPORT_ALLOWLIST].sort());
  });

  it('src/preview/ 存在且被完整扫描，它只做调度：连 node: 内置都不碰', () => {
    const previewSources = sources.filter(([file]) => file.startsWith('preview/'));

    expect(previewSources.length).toBeGreaterThanOrEqual(3);
    for (const [file, source] of previewSources) {
      expect([file, specifiersOf(source).filter((s) => !s.startsWith('.'))]).toEqual([file, []]);
    }
  });
});
