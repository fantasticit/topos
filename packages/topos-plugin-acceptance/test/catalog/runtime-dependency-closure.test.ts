import { execFile } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { stageOfficialPluginCatalog } from '../fixtures/official-plugin-runtime.js';

const WORKSPACE_ROOT = path.resolve(process.cwd(), '../..');

/**
 * 插件的界面由各自的 surface 构建产物自带，Node 后台只加载 `runtime.entry` 的闭包。
 * 浏览器依赖一旦进入后台依赖闭包，发行目录与每次 staging 都要复制并摘要数万个文件。
 */
const BROWSER_ONLY = new Set([
  'antd',
  '@ant-design/icons',
  '@phosphor-icons/react',
  '@topos/ui',
  'react-dom',
  'monaco-editor',
  'streamdown',
]);

interface WorkspacePlugin {
  readonly name: string;
  readonly runtimeEntry?: string | undefined;
  readonly runtimeDependencies?: unknown;
  readonly runtimeDependencyOmissions?: unknown;
  readonly required: readonly string[];
}

function workspacePlugins(): ReadonlyMap<string, WorkspacePlugin> {
  const found = new Map<string, WorkspacePlugin>();
  for (const directory of readdirSync(path.join(WORKSPACE_ROOT, 'packages'))) {
    let text: string;
    try {
      text = readFileSync(path.join(WORKSPACE_ROOT, 'packages', directory, 'package.json'), 'utf8');
    } catch {
      continue;
    }
    const manifest = JSON.parse(text) as {
      readonly name: string;
      readonly topos?: {
        readonly runtimeDependencies?: unknown;
        readonly runtimeDependencyOmissions?: unknown;
      };
      readonly toposPlugin?: {
        readonly runtime?: { readonly entry?: string };
        readonly capability?: {
          readonly dependencies?: readonly { readonly id: string; readonly required: boolean }[];
        };
      };
    };
    if (manifest.toposPlugin === undefined) {
      continue;
    }
    found.set(manifest.name, {
      name: manifest.name,
      runtimeEntry: manifest.toposPlugin.runtime?.entry,
      runtimeDependencies: manifest.topos?.runtimeDependencies,
      runtimeDependencyOmissions: manifest.topos?.runtimeDependencyOmissions,
      required: (manifest.toposPlugin.capability?.dependencies ?? [])
        .filter((dependency) => dependency.required)
        .map((dependency) => dependency.id),
    });
  }
  return found;
}

/** 发行策略里所有 profile 的插件包名；清单只从策略读取，不另抄一份。 */
function distributedPackages(): readonly string[] {
  const policy = JSON.parse(
    readFileSync(path.join(WORKSPACE_ROOT, 'distribution/topos-plugin-bundles.json'), 'utf8'),
  ) as {
    readonly profiles: Readonly<
      Record<string, { readonly plugins: readonly { readonly package: string }[] }>
    >;
  };
  return [
    ...new Set(
      Object.values(policy.profiles).flatMap((profile) =>
        profile.plugins.map((one) => one.package),
      ),
    ),
  ].sort();
}

/** 只带上激活所必需的依赖插件，其它插件的依赖闭包不得替被测插件遮盖缺项。 */
function requiredClosure(
  plugins: ReadonlyMap<string, WorkspacePlugin>,
  owner: string,
): ReadonlySet<string> {
  const closure = new Set<string>();
  const pending = [owner];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (!closure.has(next)) {
      closure.add(next);
      pending.push(...(plugins.get(next)?.required ?? []));
    }
  }
  return closure;
}

const LAZY_RESOLVE =
  /(?:\brequire|\)|\bimport\.meta)\.resolve\(\s*['"]((?:@[^'"/]+\/)?[^'"./][^'"]*)['"]/g;
const STATIC_IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]((?:@[^'"/]+\/)?[^'"./][^'"]*)['"]/g;
/**
 * dist 里按需 `import('包名')`：入口加载时不会走到，第一次用到才解析（曾因此漏铺依赖）。
 * 只认合法包名形状，排除打包产物里模板字符串拼出的 `import("{0}")` 一类。
 */
const LAZY_IMPORT =
  /\bimport\(\s*['"]((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(?:\/[\w.-]+)*)['"]\s*\)/g;

/** 说明符所属的包名（`@scope/name/sub` → `@scope/name`）。 */
function packageNameOf(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier);
}

/**
 * 入口 import 不会走到的解析：dist 里按需 `require.resolve` 或 `import()` 的包（如被拉起的
 * 子进程、延迟加载的库），以及随包分发（`package.json#files`）、在 dist 之外运行的脚本的静态
 * 依赖。三者都只能在用到时才炸。测试夹具等未声明分发的文件不算。
 *
 * 按需 `import()` 只核对插件自己 `dependencies` 里声明过的包：没声明的是刻意的可选引用
 * （找不到就降级），不在本条判据之内。
 */
async function deferredSpecifiers(packageRoot: string): Promise<readonly [string, string][]> {
  const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
    readonly files?: readonly string[];
    readonly dependencies?: Readonly<Record<string, string>>;
  };
  const shipped = new Set(manifest.files ?? []);
  const declared = new Set(Object.keys(manifest.dependencies ?? {}));
  const pairs: [string, string][] = [];
  for (const entry of await readdir(packageRoot, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const relative = path.relative(packageRoot, file).split(path.sep);
    if (!entry.isFile() || !/\.(?:m?js|cjs)$/.test(entry.name) || !shipped.has(relative[0] ?? '')) {
      continue;
    }
    const text = readFileSync(file, 'utf8');
    const matches =
      relative[0] === 'dist'
        ? [
            ...text.matchAll(LAZY_RESOLVE),
            ...[...text.matchAll(LAZY_IMPORT)].filter(
              (match) => match[1] !== undefined && declared.has(packageNameOf(match[1])),
            ),
          ]
        : [...text.matchAll(STATIC_IMPORT)];
    for (const match of matches) {
      if (match[1] !== undefined && !match[1].startsWith('node:')) {
        pairs.push([file, match[1]]);
      }
    }
  }
  return pairs;
}

const PLAIN_NODE_PROBE = `
import { createRequire, isBuiltin } from 'node:module';
const [entry, pairs] = JSON.parse(process.argv[1]);
const m = await import(entry);
const missing = [];
for (const [file, specifier] of pairs) {
  if (isBuiltin(specifier)) continue;
  try {
    createRequire(file).resolve(specifier);
  } catch (error) {
    if (error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') missing.push(specifier);
  }
}
process.stdout.write(JSON.stringify({ activate: typeof (m.default ?? m).activate, missing }));
`;

/**
 * 测试进程里的 import 会被别名改道回源码，证明不了铺好的闭包够用；
 * 必须让一个干净的 Node 进程只凭目录里的文件解析入口与按需依赖。
 */
async function probeInPlainNode(
  entry: string,
  pairs: readonly [string, string][],
): Promise<unknown> {
  const { NODE_OPTIONS, NODE_PATH, ...env } = process.env;
  void NODE_OPTIONS;
  void NODE_PATH;
  const result = await promisify(execFile)(
    process.execPath,
    ['--input-type=module', '-e', PLAIN_NODE_PROBE, JSON.stringify([entry, pairs])],
    { cwd: path.dirname(entry), env, windowsHide: true, timeout: 20_000 },
  );
  return JSON.parse(result.stdout) as unknown;
}

function packageNameAt(parentPath: string, name: string): string | undefined {
  const parent = path.basename(parentPath);
  if (parent === 'node_modules') {
    return name;
  }
  const scoped = path.basename(path.dirname(parentPath)) === 'node_modules';
  return scoped && parent.startsWith('@') ? `${parent}/${name}` : undefined;
}

/** 目录里任意层级 `node_modules` 下出现的、属于给定名单的包。 */
async function packagesUnder(root: string, names: ReadonlySet<string>): Promise<readonly string[]> {
  const found = new Set<string>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const name = packageNameAt(entry.parentPath, entry.name);
    if (name !== undefined && names.has(name)) {
      found.add(name);
    }
  }
  return [...found].sort();
}

/** 插件清单声明为永不随包的传递依赖（`topos.runtimeDependencyOmissions`）。 */
function declaredOmissions(owner: string): ReadonlySet<string> {
  const omissions = PLUGINS.get(owner)?.runtimeDependencyOmissions;
  return new Set(Array.isArray(omissions) ? (omissions as string[]) : []);
}

/**
 * 铺进目录的插件包根下，不在 npm 发布语义（`files` + `package.json` + README / LICENSE）
 * 里的条目。`src/`、`test/`、`coverage/` 曾整包随 catalog 进了安装包。上面那条纯 Node
 * 加载判据与本条同在一个用例里：只收发行文件之后，入口仍须加载得起来。
 */
async function unpublishedEntries(packageRoot: string): Promise<readonly string[]> {
  const files = (
    JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
      readonly files?: readonly string[];
    }
  ).files;
  // 包根下的 node_modules 是铺设出来的局部依赖闭包，不是包自身内容。
  const published = new Set([...(files ?? []), 'package.json', 'node_modules']);
  return (await readdir(packageRoot))
    .filter((name) => !published.has(name) && !/^(?:readme|license|licence)(?:\..*)?$/iu.test(name))
    .sort();
}

const PLUGINS = workspacePlugins();
const DISTRIBUTED = distributedPackages();

describe('官方插件的后台依赖闭包', () => {
  it('发行策略中带运行入口的插件都显式声明后台依赖选择', () => {
    const undeclared = DISTRIBUTED.filter((name) => {
      const plugin = PLUGINS.get(name);
      return (
        plugin?.runtimeEntry !== undefined &&
        !(
          Array.isArray(plugin.runtimeDependencies) &&
          plugin.runtimeDependencies.every((one) => typeof one === 'string')
        )
      );
    });

    expect(DISTRIBUTED.length).toBeGreaterThan(0);
    expect(undeclared).toEqual([]);
  });

  it.each(DISTRIBUTED.filter((name) => PLUGINS.get(name)?.runtimeEntry !== undefined))(
    '%s 铺入目录后可由纯 Node 加载，且后台目录不携带浏览器依赖',
    async (owner) => {
      const staged = await stageOfficialPluginCatalog(requiredClosure(PLUGINS, owner));
      try {
        const entry = staged.catalog.entries.find((one) => one.manifest.id === owner);
        expect(entry).toBeDefined();
        const runtimeEntry = path.resolve(
          staged.root,
          entry?.packageRoot ?? '',
          entry?.manifest.runtime.entry ?? '',
        );
        const packageRoot = path.resolve(staged.root, entry?.packageRoot ?? '');
        expect(await probeInPlainNode(runtimeEntry, await deferredSpecifiers(packageRoot))).toEqual(
          { activate: 'function', missing: [] },
        );
        expect(await unpublishedEntries(packageRoot)).toEqual([]);
        expect(await packagesUnder(staged.root, BROWSER_ONLY)).toEqual([]);
        // 声明为不随包的传递依赖一个都不得出现在目录里。
        expect(await packagesUnder(staged.root, declaredOmissions(owner))).toEqual([]);
      } finally {
        await staged.dispose();
      }
    },
  );
});
