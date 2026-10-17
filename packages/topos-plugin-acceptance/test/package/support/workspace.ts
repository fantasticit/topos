/**
 * 插件边界门禁共用的工作区枚举：谁是插件、谁是平台、怎样读文本、怎样去注释。
 *
 * 「谁是插件」只认 `package.json#toposPlugin`，不读迁移台账、不按包名前缀猜——新插件进仓的
 * 那一刻就被所有门禁覆盖，不需要有人记得去登记。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';

export const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../../..');
export const PACKAGES_ROOT = path.join(WORKSPACE_ROOT, 'packages');

/**
 * 受保护的平台包：不得含插件知识。`topos-plugin-contract` 等四个是插件基础设施，同样属于平台。
 * `topos-doctor` 是共享库，不是宿主，但同样不许认识任何一个插件。
 */
export const PLATFORM_PACKAGES = [
  'topos-core',
  'topos-host',
  'topos-app',
  'topos-cli',
  'topos-desktop',
  'topos-doctor',
  'topos-plugin-contract',
  'topos-plugin-runtime',
  'topos-plugin-node-api',
  'topos-plugin-ui-api',
  'topos-ui',
] as const;

/** 不是插件、也不属于平台白名单之外的插件基础设施包：插件可以依赖它们。 */
export const PLUGIN_INFRASTRUCTURE_PACKAGES = [
  '@topos/plugin-contract',
  '@topos/plugin-runtime',
  '@topos/plugin-node-api',
  '@topos/plugin-ui-api',
  '@topos/plugin-acceptance',
] as const;

export type PluginManifest = ReturnType<typeof parseToposPluginManifest>;

export interface PluginPackage {
  /** `packages/` 下的目录名。 */
  readonly dir: string;
  readonly root: string;
  /** `package.json#name`。 */
  readonly name: string;
  readonly manifest: PluginManifest;
  readonly packageJson: Readonly<Record<string, unknown>>;
}

const SKIPPED_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.turbo',
  'target',
  'binaries',
  'sidecar',
]);

export const relativeToRoot = (file: string): string =>
  path.relative(WORKSPACE_ROOT, file).replaceAll('\\', '/');

/** 全部带 `toposPlugin` manifest 的包（含连接器与消息通道）。 */
export function pluginPackages(): readonly PluginPackage[] {
  return readdirSync(PACKAGES_ROOT)
    .sort()
    .flatMap((dir) => {
      const root = path.join(PACKAGES_ROOT, dir);
      const file = path.join(root, 'package.json');
      if (!statSync(root).isDirectory() || !existsSync(file)) {
        return [];
      }
      const raw = readFileSync(file, 'utf8');
      const json = JSON.parse(raw) as Record<string, unknown>;
      if (typeof json.toposPlugin !== 'object' || json.toposPlugin === null) {
        return [];
      }
      return [
        {
          dir,
          root,
          name: String(json.name),
          manifest: parseToposPluginManifest(raw),
          packageJson: json,
        },
      ];
    });
}

/** 目录下全部文件（跳过构建产物与依赖）；`extensions` 缺省为不限。 */
export function filesIn(directory: string, extensions?: ReadonlySet<string>): readonly string[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED_DIRS.has(entry.name)) {
      return [];
    }
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return filesIn(target, extensions);
    }
    return extensions === undefined || extensions.has(path.extname(entry.name)) ? [target] : [];
  });
}

export const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);

/** 包根目录下的直属文件（配置文件所在处）。 */
export function rootFilesOf(root: string, extensions: ReadonlySet<string>): readonly string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && extensions.has(path.extname(entry.name)))
    .map((entry) => path.join(root, entry.name));
}

/**
 * 去掉 `//` 与 `/* *\/` 注释，字符串与模板字面量里的 `//` 原样保留。
 * 不识别正则字面量（漏报，不会误报）。
 */
export function stripComments(source: string): string {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const ch = source[index]!;
    const next = source[index + 1];
    if (ch === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        index += 1;
      }
    } else if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      let end = index + 1;
      while (end < source.length && source[end] !== ch) {
        end += source[end] === '\\' ? 2 : 1;
      }
      out += source.slice(index, end + 1);
      index = end + 1;
    } else {
      out += ch;
      index += 1;
    }
  }
  return out;
}

/** 声明在 `package.json` 三类依赖里的包名。 */
export function declaredDependencies(packageJson: Readonly<Record<string, unknown>>): Set<string> {
  return new Set(
    ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap(
      (field) => Object.keys((packageJson[field] ?? {}) as Record<string, unknown>),
    ),
  );
}

/** 构建期写出的 / 随插件目录分发的载荷，不是平台源码。 */
const PAYLOAD_ROOTS = [
  'packages/topos-desktop/src-tauri/plugin-catalog',
  'packages/topos-desktop/src-tauri/gen',
];

const UTF8 = new TextDecoder('utf-8', { fatal: false });

/** 包目录下全部文本文件（含 md、css、json、gallery、配置），二进制与构建产物除外。 */
export function textFilesUnder(root: string): readonly string[] {
  return filesIn(root).filter((file) => {
    const relative = relativeToRoot(file);
    return !PAYLOAD_ROOTS.some(
      (payload) => relative === payload || relative.startsWith(`${payload}/`),
    );
  });
}

/** 读文本；含 NUL 的当作二进制返回 `undefined`。 */
export function textOf(file: string): string | undefined {
  const bytes = readFileSync(file);
  return bytes.includes(0) ? undefined : UTF8.decode(bytes);
}
