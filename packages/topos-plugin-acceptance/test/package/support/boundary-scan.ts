/**
 * 插件包「向外伸手」的扫描：插件之间的引用、对平台包与仓库级目录的路径、对界面内部目录的深引用、
 * 数据命名空间重叠。每个函数只回答「命中了什么」，要不要放行由用例对着登记表判。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  CODE_EXTENSIONS,
  PLUGIN_INFRASTRUCTURE_PACKAGES,
  declaredDependencies,
  filesIn,
  relativeToRoot,
  rootFilesOf,
  stripComments,
  type PluginPackage,
} from './workspace.js';

const PLUGIN_ID =
  /(['"`])(@topos\/(?:plugin|connector|assistant-channel)-[a-z0-9-]+)(\/[^'"`]*)?\1/gu;
const CONFIG_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json']);
const INFRASTRUCTURE = new Set<string>(PLUGIN_INFRASTRUCTURE_PACKAGES);

export interface Reference {
  readonly file: string;
  readonly text: string;
}

/** 插件包里全部代码文件（src、test、包根配置），按「是否配置文件」分类。 */
export function pluginFiles(plugin: PluginPackage): readonly {
  readonly file: string;
  readonly area: 'src' | 'test' | 'config';
}[] {
  return [
    ...filesIn(path.join(plugin.root, 'src'), CODE_EXTENSIONS).map((file) => ({
      file,
      area: 'src' as const,
    })),
    ...filesIn(path.join(plugin.root, 'test'), CODE_EXTENSIONS).map((file) => ({
      file,
      area: 'test' as const,
    })),
    ...rootFilesOf(plugin.root, CONFIG_EXTENSIONS).map((file) => ({
      file,
      area: 'config' as const,
    })),
  ];
}

/** 去注释后的文本；JSON 没有注释，原样。 */
export function codeOf(file: string): string {
  const text = readFileSync(file, 'utf8');
  return file.endsWith('.json') ? text : stripComments(text);
}

export interface PluginReference extends Reference {
  readonly id: string;
  readonly kind: 'import' | 'string';
  readonly area: 'src' | 'test' | 'config';
}

/** 代码里写出的其他插件包名（import 说明符或字符串），基础设施包与自身除外。 */
export function pluginReferences(plugin: PluginPackage): readonly PluginReference[] {
  return pluginFiles(plugin).flatMap(({ file, area }) => {
    if (file.endsWith('package.json')) {
      return [];
    }
    const code = codeOf(file);
    return [...code.matchAll(PLUGIN_ID)].flatMap((match) => {
      const id = match[2] ?? '';
      if (INFRASTRUCTURE.has(id) || id === plugin.name) {
        return [];
      }
      const before = code.slice(Math.max(0, (match.index ?? 0) - 40), match.index);
      const kind = /(?:\bfrom|\bimport\s*\(?|\brequire\(|\bmock\()\s*$/u.test(before)
        ? ('import' as const)
        : ('string' as const);
      return [{ file: relativeToRoot(file), text: match[0], id, kind, area }];
    });
  });
}

/** manifest 与 package.json 里分别声明了哪些插件依赖。 */
export function declaredPluginDependencies(plugin: PluginPackage): {
  readonly packageJson: ReadonlySet<string>;
  readonly manifest: ReadonlySet<string>;
} {
  return {
    packageJson: declaredDependencies(plugin.packageJson),
    manifest: new Set(plugin.manifest.capability.dependencies.map((dependency) => dependency.id)),
  };
}

const PLATFORM_DIRS = 'core|app|host|cli|desktop|ui|doctor';
/** 平台包的路径字面量：`../topos-x…`，或不带 `../` 但落进 `src` / `test` 的写法。 */
const PLATFORM_PATH = new RegExp(
  String.raw`(?:\.\.\/)?topos-(${PLATFORM_DIRS})(?![\w-])(\/\*\*|\/[^'"\x60\s*]*)?`,
  'gu',
);
const PLUGIN_PATH = new RegExp(
  String.raw`\.\.\/(topos-(?:plugin|connector|assistant-channel)-[a-z0-9-]+)(\/\*\*|\/[^'"\x60\s*]*)?`,
  'gu',
);
const REPO_LEVEL_PATH = /\.\.\/\.\.\/(?:tools|openspec|rules|distribution|eval|vendor|patches)\b/gu;
const PLUGIN_INFRASTRUCTURE_DIRS = new Set([
  'topos-plugin-contract',
  'topos-plugin-runtime',
  'topos-plugin-node-api',
  'topos-plugin-ui-api',
  'topos-plugin-acceptance',
]);

const packageNameOf = (dir: string): string =>
  dir
    .replace(/^topos-plugin-/u, '@topos/plugin-')
    .replace(/^topos-connector-/u, '@topos/connector-')
    .replace(/^topos-assistant-channel-/u, '@topos/assistant-channel-')
    .replace(/^topos-(core|app|host|cli|desktop|ui|doctor)$/u, '@topos/$1');

/**
 * 配置文件（vitest / vite / tsconfig）里允许的写法：把**已声明的依赖**别名到它的 `src`、
 * 作为 tsconfig 工程引用写 `../x`、或写覆盖率排除项 `../x/**`。这是仓库既定的开发期约定。
 */
function sanctionedInConfig(
  plugin: PluginPackage,
  dir: string,
  rest: string,
  area: 'src' | 'test' | 'config',
): boolean {
  if (area !== 'config') {
    return false;
  }
  const declared = declaredDependencies(plugin.packageJson);
  const target = rest === '' || rest === '/**' || rest === '/src' || rest.startsWith('/src/');
  /* core 是插件的公开地基（开发期别名与工程引用无需逐个声明）；其余包必须是已声明的依赖。 */
  return target && (dir === 'topos-core' || declared.has(packageNameOf(dir)));
}

/** 平台包（含 `topos-ui`、`topos-doctor`）的路径字面量；配置里已声明依赖的开发期别名除外。 */
export function platformPathHits(
  code: string,
  plugin: PluginPackage,
  area: 'src' | 'test' | 'config',
): readonly string[] {
  return [...code.matchAll(PLATFORM_PATH)].flatMap((match) => {
    const [text, name = '', rest = ''] = match;
    const relative = text.startsWith('../');
    if (!relative && !rest.startsWith('/src') && !rest.startsWith('/test')) {
      return [];
    }
    return sanctionedInConfig(plugin, `topos-${name}`, rest, area) ? [] : [text];
  });
}

/** 指向**另一个插件包**的路径字面量；插件基础设施包不算「别的插件」。 */
export function crossPluginPathHits(
  code: string,
  plugin: PluginPackage,
  area: 'src' | 'test' | 'config',
): readonly string[] {
  return [...code.matchAll(PLUGIN_PATH)].flatMap((match) => {
    const [text, dir = '', rest = ''] = match;
    if (dir === plugin.dir || PLUGIN_INFRASTRUCTURE_DIRS.has(dir)) {
      return [];
    }
    return sanctionedInConfig(plugin, dir, rest, area) ? [] : [text];
  });
}

/** 指向仓库级目录（`tools/`、`openspec/`…）的路径字面量。 */
export function repoLevelPathHits(code: string): readonly string[] {
  return [...code.matchAll(REPO_LEVEL_PATH)].map((match) => match[0]);
}

const UI_INTERNAL = /(['"`])@topos\/ui\/(?:features|platform|app)\/[^'"`]*\1/gu;

/** 深引用界面包内部目录（`features/*`、`platform/*`、`app/*`），公开面是 `@topos/plugin-ui-api` 等入口。 */
export function uiInternalHits(code: string): readonly string[] {
  return [...code.matchAll(UI_INTERNAL)].map((match) => match[0]);
}

const NAMESPACE_CALL =
  /\b(?:userDataDocKey\([^,()]+,\s*|(?:user|workspace|layout|paths|\w*Layout)\w*(?:\([^()]*\))?\.dataDir\(\s*|\bdataDir\(\s*)(['"`])([\w.-]+)\1/gu;

/** 一段代码里用字面量声明占用的数据命名空间（`userDataDocKey(u, 'x', …)` / `.dataDir('x')`）。 */
export function namespacesIn(code: string): readonly string[] {
  return [...code.matchAll(NAMESPACE_CALL)].map((match) => match[2] ?? '');
}
