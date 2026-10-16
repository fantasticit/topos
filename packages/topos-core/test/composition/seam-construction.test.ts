import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as runtimeEntry from '@/index';

/**
 * design §4.1：**除组合根外，任何模块只接收已装配好的接缝，不自行构造。**
 *
 * 这条要能被机检。本包已有的先例是对**真实源码树**做静态扫描
 * （test/store/persistence-boundary.test.ts），这里沿用同一手法，理由有三：
 *  1. 它覆盖 ESLint 的 no-restricted-imports 够不着的形态——动态 `import()`、
 *     `require()`、以及"先整体 import 再取属性"的调用；
 *  2. 约束的对象是**调用位置**而不是 import 位置，用 no-restricted-imports 表达
 *     只能禁到模块粒度，会把"只想引个类型"的模块一并误伤；
 *  3. 真正的自定义 lint 规则得落在 `eslint-plugin-topos` 里，而那是一个**独立于
 *     两个包之外**的东西——把包的结构性不变量寄存在一个包外的 lint 插件里，
 *     等于给"可独立发布"埋一颗雷：拿走包、丢掉插件，不变量就静默消失了。
 *
 * 第二道闸在包的公开面上：运行时入口根本不导出这些工厂，包外无从构造。
 */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
const compositionRoot = path.join('composition');
// `src/testing/` 是「测试里的组合根」：夹具里调用真实工厂是它的本职。它能不能进产线，
// 由 test/package/testing-surface.test.ts 的结构门禁守，不在这里。
const testingRoot = path.join('testing');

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

/** 接缝的具体实现工厂：定义在两个豁免目录里、名字形如 `createLocalXxx` / `createNodeXxx`。 */
async function factoryNames(): Promise<string[]> {
  const files = [
    ...(await listSourceFiles(path.join(srcRoot, 'store', 'local'))),
    ...(await listSourceFiles(path.join(srcRoot, 'node'))),
  ];
  const names = new Set<string>();
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/export function (create(?:Local|Node)[A-Za-z0-9]*)/g)) {
      names.add(match[1] ?? '');
    }
  }
  return [...names].sort();
}

/**
 * 去掉注释再扫。
 *
 * 注释里提到一个工厂是**好事**（`src/scope/paths.ts` 就写明了它的生产实现是谁装配的），
 * 把它当违规会逼人删掉最该留下的那几行说明。
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * 调用点：排除定义自身（`function NAME(`），转出（`export { NAME } from`）不带括号本就不匹配。
 * 允许带类型实参的调用（`createLocalEventStore<SessionEvent>({...})`）。
 */
function callsFactory(source: string, name: string): boolean {
  return new RegExp(`(?<!function )\\b${name}\\s*(?:<[^<>]*>)?\\s*\\(`).test(stripComments(source));
}

describe('接缝具体化只发生在组合根', () => {
  it('扫描规则本身有效：确实认出了本地实现与 Node 适配层的工厂', async () => {
    const names = await factoryNames();

    expect(names).toContain('createLocalDocStore');
    expect(names).toContain('createNodePathResolver');
  });

  it('src/ 下只有 composition/ 调用这些工厂，其余模块一律接收已装配好的接缝', async () => {
    const names = await factoryNames();
    const files = await listSourceFiles(srcRoot);
    const offenders: string[] = [];

    for (const file of files) {
      const relative = path.relative(srcRoot, file);
      if (relative.startsWith(compositionRoot) || relative.startsWith(testingRoot)) {
        continue;
      }
      // 定义自身（`export function createLocalX(`）与转出（`export { createLocalX } from`）
      // 都不算调用，前者被 lookbehind 排除，后者本就不带括号。
      const source = await readFile(file, 'utf8');
      if (names.some((name) => callsFactory(source, name))) {
        offenders.push(relative);
      }
    }

    expect(offenders).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  });

  it('豁免不是空头支票：本阶段的四个接缝确实在组合根里被具体化，规则不是在空转', async () => {
    // 只钉住本阶段装配的那几个。别的阶段新增的工厂由上一条（禁止在 composition 之外调用）
    // 兜住，不在这里逐个点名——那会让本用例随别人的进度反复失败。
    const assembled = [
      'createLocalDocStore',
      'createLocalBlobStore',
      'createLocalEventStore',
      'createNodePathResolver',
      // 提示词两个端口同样要在名单里：它们此前只在测试里被构造过，
      // 生产中没有任何地方装配得起来——与 PathResolver 曾经的处境完全一样。
      'createNodePromptFileSystem',
      'createNodePromptWatcher',
    ];
    const files = await listSourceFiles(path.join(srcRoot, 'composition'));
    const sources = await Promise.all(files.map((file) => readFile(file, 'utf8')));

    const missing = assembled.filter(
      (name) => !sources.some((source) => callsFactory(source, name)),
    );

    expect(missing).toEqual([]);
    expect(await factoryNames()).toEqual(expect.arrayContaining(assembled));
  });
});

describe('包的公开面', () => {
  it('运行时入口不导出任何具体实现工厂：包外没有第二个装配点', () => {
    const leaked = Object.keys(runtimeEntry).filter((name) => /^create(Local|Node)/.test(name));

    expect(leaked).toEqual([]);
  });

  it('运行时入口导出组合根本身，消费者由此拿到装配好的上下文', () => {
    const required = [
      'createProcessContext',
      'openWorkspaceContext',
      'openSessionContext',
      'beginRun',
    ];

    expect(required.filter((name) => !(name in runtimeEntry))).toEqual([]);
  });
});
