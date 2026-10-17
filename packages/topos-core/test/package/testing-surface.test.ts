/**
 * `@topos/core/testing` 的结构门禁（openspec/changes/topos-core-testing-surface design §4-1）。
 *
 * 守的是三件事：testing 面进不了产线、testing 面自己不沾测试框架与 `@/` 别名、
 * 它导出什么是一张看得见的名单。扫的是真实源码树与真实 `package.json`，不是镜像。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as testingSurface from '@/testing/index';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
const testingRoot = path.join(srcRoot, 'testing');

const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  exports: Record<string, { types: string; import: string } | string>;
};

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** 一个文件上的全部模块边（值边与类型边都算：对「引不引 testing」这件事，类型边同样是依赖）。 */
function specifiersOf(source: string): readonly string[] {
  const code = stripComments(source);
  const statics = [...code.matchAll(/\b(?:import|export)\s+[^;]*?from\s*['"]([^'"]+)['"]/g)];
  const bare = [...code.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)];
  const dynamic = [...code.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)];
  return [...statics, ...bare, ...dynamic].map((match) => match[1] ?? '');
}

function resolveRelative(from: string, specifier: string): string {
  return path.resolve(path.dirname(from), specifier.replace(/\.js$/, '.ts'));
}

function isTestingFile(file: string): boolean {
  return file === testingRoot || file.startsWith(`${testingRoot}${path.sep}`);
}

/** 这条边是否指向 testing 面：相对路径落进 src/testing，或包名子路径。 */
function reachesTesting(from: string, specifier: string): boolean {
  if (specifier.startsWith('.')) {
    const target = resolveRelative(from, specifier);
    return isTestingFile(target) || isTestingFile(target.replace(/\.ts$/, ''));
  }
  return specifier === '@topos/core/testing' || specifier.startsWith('@topos/core/testing/');
}

/** 从入口沿相对边走到不动点。走不到的相对边直接抛：静默跳过等于漏扫。 */
function closureOf(entry: string): readonly string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) {
      continue;
    }
    if (!existsSync(file)) {
      throw new Error(`模块图里的文件不存在：${path.relative(packageRoot, file)}`);
    }
    seen.add(file);
    for (const spec of specifiersOf(readFileSync(file, 'utf8'))) {
      if (spec.startsWith('.')) {
        queue.push(resolveRelative(file, spec));
      }
    }
  }
  return [...seen];
}

const sourceOf = (distPath: string): string =>
  path.join(packageRoot, distPath.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'));

const productionEntries = Object.entries(manifest.exports).flatMap(([name, target]) =>
  name === './testing' || typeof target !== 'object' ? [] : [[name, sourceOf(target.import)]],
) as readonly (readonly [string, string])[];

describe('testing 面进不了产线', () => {
  it('扫描规则本身有效：src 下有文件、有一批生产入口，且 testing 目录里确实有文件', () => {
    expect(listFiles(srcRoot).length).toBeGreaterThan(100);
    expect(productionEntries.length).toBeGreaterThanOrEqual(10);
    expect(listFiles(testingRoot).length).toBeGreaterThanOrEqual(7);
  });

  it('src/testing 之外没有任何文件 import testing（相对路径或包名子路径）', () => {
    const offenders = listFiles(srcRoot)
      .filter((file) => !isTestingFile(file))
      .filter((file) =>
        specifiersOf(readFileSync(file, 'utf8')).some((spec) => reachesTesting(file, spec)),
      )
      .map((file) => path.relative(srcRoot, file));

    expect(offenders).toEqual([]);
  });

  it.each(productionEntries)('入口 %s 的传递闭包到不了 src/testing', (_name, entry) => {
    const closure = closureOf(entry);

    expect(closure.length).toBeGreaterThanOrEqual(1);
    expect(closure.filter(isTestingFile).map((f) => path.relative(srcRoot, f))).toEqual([]);
  });

  it('检测函数自己有区分力：合成的引用必须被认出来，合法的相邻路径不误伤', () => {
    const from = path.join(srcRoot, 'store', 'index.ts');

    expect(reachesTesting(from, '../testing/index.js')).toBe(true);
    expect(reachesTesting(from, '../testing')).toBe(true);
    expect(reachesTesting(from, '@topos/core/testing')).toBe(true);
    expect(reachesTesting(from, '../testing-tools/index.js')).toBe(false);
    expect(reachesTesting(from, './local/event-store.js')).toBe(false);
    expect(specifiersOf("export { a } from '../testing/index.js';")).toEqual([
      '../testing/index.js',
    ]);
  });
});

describe('testing 面自身的约束', () => {
  const files = listFiles(testingRoot);

  it('不 import 测试框架：@topos/core 不能凭空多一条对 vitest 的运行时依赖', () => {
    const offenders = files.flatMap((file) =>
      specifiersOf(readFileSync(file, 'utf8'))
        .filter((spec) => /^(vitest|node:test|@vitest\/.*)(\/.*)?$/.test(spec))
        .map((spec) => `${path.relative(srcRoot, file)} -> ${spec}`),
    );

    expect(offenders).toEqual([]);
  });

  it('只用相对 import，不用 @/ 别名：各插件把 @topos/core/* 别名到 core 的 src，@/ 会指错包', () => {
    const offenders = files.flatMap((file) =>
      specifiersOf(readFileSync(file, 'utf8'))
        .filter((spec) => spec.startsWith('@/') || spec.startsWith('@core/'))
        .map((spec) => `${path.relative(srcRoot, file)} -> ${spec}`),
    );

    expect(offenders).toEqual([]);
  });

  it('导出名单钉成快照：增删导出是一个看得见的动作', () => {
    expect(Object.keys(testingSurface).sort()).toEqual([
      'assistantMessage',
      'at',
      'collectEvents',
      'collectTelemetry',
      'completion',
      'createFakeTransport',
      'createLocalBlobStore',
      'createLocalDocStore',
      'createLocalEventStore',
      'createNodePathResolver',
      'createNodeProcessRunner',
      'createNodePromptFileSystem',
      'createNodeWorkspaceFs',
      'dropHome',
      'failingTool',
      'fakeRunner',
      'fakeSandbox',
      'fakeTool',
      'log',
      'makeAgentFixture',
      'makeHome',
      'makeLoopFixture',
      'makeToolContext',
      'memoryDocStore',
      'messagesOf',
      'recordingSleep',
      'runModel',
      'runSettled',
      'runUsage',
      'sealedFactProblemOf',
      'stubBlobStore',
      'stubEventStore',
      'textStep',
      'toolCall',
      'toolResult',
      'toolStep',
      'truncatedStep',
      'turnEnded',
      'turnStarted',
      'usage',
      'userInput',
      'userMessage',
      'validReplayEntryContent',
    ]);
  });
});

describe('package.json 的 ./testing 出口', () => {
  it('存在，且指向 dist/testing/index.*，源文件在', () => {
    const target = manifest.exports['./testing'];

    expect(target).toEqual({
      types: './dist/testing/index.d.ts',
      import: './dist/testing/index.js',
    });
    expect(existsSync(sourceOf((target as { import: string }).import))).toBe(true);
  });

  it('运行时入口 . 不转出 testing 面的任何夹具名', async () => {
    const root = await import('@/index');
    const fixtureNames = ['makeAgentFixture', 'createFakeTransport', 'makeLoopFixture', 'fakeTool'];

    expect(fixtureNames.filter((name) => name in root)).toEqual([]);
  });
});
