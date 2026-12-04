/**
 * **旧 `toposKernel` 轨在 core 里一处都不剩**（design §23.1，tasks §10.3）。
 *
 * 那条轨是「清单解析 → 发现 → 授信账本 → 加载器 → 注册面」一整串；它整块删除，
 * 不做迁移。这里守三件事：
 *
 *  1. 那几份文件不许回来；
 *  2. `src/**` 的**标识符与字符串字面量**里不许再出现那一族符号（按 AST 判，注释里
 *     记一笔历史不算——注释不进构建产物，而拿文本扫会逼人把裁决记录删掉）；
 *  3. 包的每个公开入口的运行时导出里不许再出现它们。
 *
 * 保留的纯原语（`pluginPromptFlag`、`plugin-commands`、`plugin-control`、
 * `registerModelVisibleEvent`、`registerRunInterceptor`）不受影响：它们的名字不落在下面
 * 那条判据里。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');

const REMOVED_FILES = [
  'plugin/manifest.ts',
  'plugin/trust.ts',
  'plugin/loader.ts',
  'node/kernel-plugins.ts',
  'composition/kernel-plugins.ts',
  'composition/kernel-plugin-contrib.ts',
] as const;

/**
 * 旧轨那一族的名字：parser（清单字段与解析）、trust（授信账本）、loader / discovery /
 * registrar（`loadKernelPlugins` / `discoverKernelPlugins` / `createKernelPluginRegistry`
 * 与 `bootKernelPlugins` / `surveyKernelPlugins` / `revokeKernelPluginTrust`）。
 *
 * 外加旧式 control 形状 `ControlContribution<Context>`（`plugin-control` 入口）：它不带平台
 * 契约标记，曾让插件 control 拿到宿主全量对象；平台契约是 `@topos/plugin-node-api` 的
 * `PluginControlContribution`，这个名字整词匹配，不误伤带前缀的那些。
 */
const LEGACY_SYMBOL =
  /KernelPlugin|kernelPlugin|toposKernel|PluginTrust|pluginTrust|TrustLedger|trustLedger|TRUST_LEDGER|plugin-trust\.json|KERNEL_REGISTER_KEYS|PLUGIN_NOTICE_CODES|PLUGIN_KERNEL_MANIFEST_FIELD|promptDirectoriesMissedByOpenWorkspace|pluginPromptDirectory|registerPluginModelVisibleEvent|registerPluginRunInterceptor|^ControlContribution$/u;

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const file = path.join(dir, entry);
    if (statSync(file).isDirectory()) {
      return sourceFiles(file);
    }
    return /\.tsx?$/u.test(entry) ? [file] : [];
  });
}

function legacyReferencesIn(sourceText: string, file: string): readonly string[] {
  const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  const hits: string[] = [];
  const visit = (node: ts.Node): void => {
    const text = ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : undefined;
    if (text !== undefined && LEGACY_SYMBOL.test(text)) {
      const position = source.getLineAndCharacterOfPosition(node.getStart(source));
      hits.push(`${path.relative(packageRoot, file)}:${position.line + 1}:${text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

/** `package.json` 的每个代码入口 → 它的源码文件（`./dist/x/y.js` → `src/x/y.ts`）。 */
function entrySources(): readonly string[] {
  const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
    exports: Record<string, { import: string } | string>;
  };
  return Object.values(manifest.exports)
    .flatMap((target) => (typeof target === 'string' ? [] : [target.import]))
    .map((dist) =>
      path.join(packageRoot, dist.replace(/^\.\/dist\//u, 'src/').replace(/\.js$/u, '.ts')),
    );
}

describe('core 的旧 toposKernel 轨已删除', () => {
  it('旧 parser / trust / loader / discovery / registrar 文件不得回来', () => {
    expect(REMOVED_FILES.filter((file) => existsSync(path.join(srcRoot, file)))).toEqual([]);
  });

  it('src 的标识符与字符串字面量里不含旧轨符号', () => {
    const references = sourceFiles(srcRoot).flatMap((file) =>
      legacyReferencesIn(readFileSync(file, 'utf8'), file),
    );

    expect(references).toEqual([]);
  });

  it('import 别名、字符串属性与类型位置都绕不过 AST 判据', () => {
    const source = `
      import { loadKernelPlugins as load } from './plugin/loader.js';
      const field = manifest['toposKernel'];
      export type Store = PluginTrustStore;
      void load(field);
    `;

    const mutationFile = path.join('src', 'mutation.ts');
    expect(legacyReferencesIn(source, path.join(packageRoot, mutationFile))).toEqual([
      `${mutationFile}:2:loadKernelPlugins`,
      `${mutationFile}:3:toposKernel`,
      `${mutationFile}:4:PluginTrustStore`,
    ]);
  });

  it('每个公开入口的运行时导出里不含旧轨符号', { timeout: 20_000 }, async () => {
    const sources = entrySources();
    expect(sources.length).toBeGreaterThan(1);

    const leaked: string[] = [];
    for (const file of sources) {
      const entry = (await import(file)) as Record<string, unknown>;
      for (const name of Object.keys(entry).filter((one) => LEGACY_SYMBOL.test(one))) {
        leaked.push(`${path.relative(packageRoot, file)}:${name}`);
      }
    }

    expect(leaked).toEqual([]);
  });

  it('保留的纯原语仍从根入口转出', async () => {
    const root = (await import('@/index')) as Record<string, unknown>;

    expect(
      ['pluginPromptFlag', 'registerRunInterceptor', 'PluginError', 'expertsWithPlugins'].filter(
        (name) => typeof root[name] !== 'function',
      ),
    ).toEqual([]);
  });
});
