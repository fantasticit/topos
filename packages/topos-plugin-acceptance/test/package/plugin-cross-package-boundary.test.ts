/**
 * 插件向外伸手的四类越界（第二轮审计 S5 / S7 / G2 / G3）。
 *
 * 1. **插件之间的引用必须声明**：src / test 里 `import` 另一个插件包，必须写进 `package.json` 依赖；
 *    src 里出现另一个插件的包名（`import` 或 `peers.call` 目标），必须写进 manifest
 *    `capability.dependencies`。插件间只走声明过的依赖，缺席时可选依赖要能降级。
 * 2. **路径字面量**：不得按路径伸进平台包（含 `topos-ui`、`topos-doctor`）或另一个插件包的内部；
 *    配置文件里把「已声明的依赖」别名到它的 `src` 是既定的开发期约定，除此以外一律不行。
 *    指向 `tools/`、`openspec/` 等仓库级目录的路径单列登记表（构建链）。
 * 3. **界面包内部目录**：不得深引用 `@topos/ui/(features|platform|app)/…`；公开面是
 *    `@topos/plugin-ui-api` 与 `@topos/ui` 的 `shared` / `surface` / `agent` / `rpc` 入口。
 * 4. **数据命名空间不重叠**：`userDataDocKey(uid, 'x', …)` / `.dataDir('x')` 里的字面量命名空间，
 *    只能有一个插件使用；两个插件用同一个名字，就是在读写对方的键空间。
 *
 * 存量登记在 `support/boundary-debt.ts`，逐条写理由，每一条都必须仍然命中。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CROSS_PLUGIN_PATH_DEBT,
  PLATFORM_PATH_DEBT,
  REPO_LEVEL_DEBT,
  SHARED_NAMESPACE_DEBT,
  UI_INTERNAL_DEBT,
} from './support/boundary-debt.js';
import {
  codeOf,
  crossPluginPathHits,
  declaredPluginDependencies,
  namespacesIn,
  platformPathHits,
  pluginFiles,
  pluginReferences,
  repoLevelPathHits,
  uiInternalHits,
} from './support/boundary-scan.js';
import {
  filesIn,
  pluginPackages,
  relativeToRoot,
  type PluginPackage,
} from './support/workspace.js';

const PLUGINS = pluginPackages();

/** 构建链上的共享脚本引用：vite 配置与 package.json 的 scripts。 */
const BUILD_TOOLING_FILE = /(?:^|\/)(?:vite[\w.-]*config\.[mc]?[jt]s|package\.json)$/u;

export function isBuildToolingFile(file: string): boolean {
  return BUILD_TOOLING_FILE.test(file.replaceAll('\\', '/'));
}

function perFile(
  hitsOf: (
    plugin: PluginPackage,
    file: string,
    area: 'src' | 'test' | 'config',
  ) => readonly string[],
): ReadonlyMap<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  for (const plugin of PLUGINS) {
    for (const { file, area } of pluginFiles(plugin)) {
      const hits = hitsOf(plugin, file, area);
      if (hits.length > 0) {
        result.set(relativeToRoot(file), hits);
      }
    }
  }
  return result;
}

function unregistered(
  found: ReadonlyMap<string, readonly string[]>,
  debt: Readonly<Record<string, string>>,
): readonly string[] {
  return [...found]
    .filter(([file]) => !(file in debt))
    .map(([file, hits]) => `${file}: ${hits.join(' | ')}`);
}

function staleDebt(
  found: ReadonlyMap<string, readonly string[]>,
  debt: Readonly<Record<string, string>>,
): readonly string[] {
  return Object.entries(debt)
    .filter(([file, reason]) => !found.has(file) || reason.trim().length < 20)
    .map(([file]) => file);
}

describe('插件之间的引用必须声明', () => {
  it('src / test 里 import 的其他插件包都写进了 package.json 依赖', () => {
    const missing = PLUGINS.flatMap((plugin) => {
      const { packageJson } = declaredPluginDependencies(plugin);
      return pluginReferences(plugin)
        .filter((ref) => ref.kind === 'import' && ref.area !== 'config' && !packageJson.has(ref.id))
        .map((ref) => `${ref.file}: ${ref.id}`);
    });
    expect(missing).toEqual([]);
  });

  it('src 里出现的其他插件包名（import 或 peers.call 目标）都写进了 manifest 依赖', () => {
    const missing = PLUGINS.flatMap((plugin) => {
      const { manifest } = declaredPluginDependencies(plugin);
      return pluginReferences(plugin)
        .filter((ref) => ref.area === 'src' && !manifest.has(ref.id))
        .map((ref) => `${ref.file}: ${ref.id}`);
    });
    expect(missing).toEqual([]);
  });

  it('枚举覆盖连接器、消息通道与新近的插件', () => {
    const dirs = new Set(PLUGINS.map((plugin) => plugin.dir));
    for (const dir of [
      'topos-connector-github',
      'topos-assistant-channel-weixin',
      'topos-plugin-web',
    ]) {
      expect(dirs.has(dir), dir).toBe(true);
    }
  });
});

describe('插件不按路径伸进平台包与其他插件', () => {
  it('不出现 topos-(core|app|host|cli|desktop|ui|doctor) 的内部路径（开发期别名由既有门禁登记）', () => {
    const found = perFile((plugin, file, area) => platformPathHits(codeOf(file), plugin, area));
    expect(unregistered(found, PLATFORM_PATH_DEBT)).toEqual([]);
    expect(staleDebt(found, PLATFORM_PATH_DEBT)).toEqual([]);
  });

  it('不按路径读其他插件包；配置里仅允许把已声明依赖别名到它的 src', () => {
    const found = perFile((plugin, file, area) => crossPluginPathHits(codeOf(file), plugin, area));
    expect(unregistered(found, CROSS_PLUGIN_PATH_DEBT)).toEqual([]);
    expect(staleDebt(found, CROSS_PLUGIN_PATH_DEBT)).toEqual([]);
  });

  it('不按路径伸进 tools / openspec / rules 等仓库级目录（构建链脚本除外）', () => {
    const found = perFile((_plugin, file) =>
      isBuildToolingFile(file) ? [] : repoLevelPathHits(codeOf(file)),
    );
    expect(unregistered(found, REPO_LEVEL_DEBT)).toEqual([]);
    expect(staleDebt(found, REPO_LEVEL_DEBT)).toEqual([]);
  });

  it('路径判定自检', () => {
    const own = PLUGINS.find((plugin) => plugin.dir === 'topos-plugin-automation')!;
    expect(platformPathHits("from '../topos-ui/src/x'", own, 'src')).toHaveLength(1);
    expect(platformPathHits("'../topos-doctor'", own, 'test')).toHaveLength(1);
    expect(platformPathHits("'../topos-plugin-contract/src/x'", own, 'src')).toEqual([]);
    expect(platformPathHits("'../topos-core/src/x.ts'", own, 'src')).toHaveLength(1);
    expect(platformPathHits("'../topos-core/src/x.ts'", own, 'config')).toEqual([]);
    expect(platformPathHits("'../topos-host/src/x.ts'", own, 'config')).toHaveLength(1);
    expect(platformPathHits("'../topos-core/**'", own, 'config')).toEqual([]);
    expect(crossPluginPathHits("'../topos-plugin-wiki/src/a.ts'", own, 'test')).toHaveLength(1);
    expect(crossPluginPathHits("'../topos-plugin-wiki/**'", own, 'config')).toHaveLength(1);
    expect(crossPluginPathHits("'../topos-plugin-wiki/src/a.ts'", own, 'src')).toHaveLength(1);
    expect(crossPluginPathHits("'../topos-plugin-node-api/src/index.ts'", own, 'config')).toEqual(
      [],
    );
    expect(crossPluginPathHits("'../topos-plugin-automation/src/a.ts'", own, 'test')).toEqual([]);
    expect(repoLevelPathHits("import '../../tools/x.mjs'")).toHaveLength(1);
    expect(repoLevelPathHits("import '../../toolsbox/x.mjs'")).toEqual([]);
  });
});

describe('插件不深引用界面包内部目录', () => {
  it('不出现 @topos/ui/(features|platform|app)/…（登记在案的存量除外）', () => {
    const found = perFile((_plugin, file) => uiInternalHits(codeOf(file)));
    expect(unregistered(found, UI_INTERNAL_DEBT)).toEqual([]);
    expect(staleDebt(found, UI_INTERNAL_DEBT)).toEqual([]);
  });

  it('判定自检', () => {
    expect(uiInternalHits("import x from '@topos/ui/features/a/b.js'")).toHaveLength(1);
    expect(uiInternalHits("import x from '@topos/ui/platform/host/c.js'")).toHaveLength(1);
    expect(uiInternalHits("import x from '@topos/ui/shared/ui/Button.js'")).toEqual([]);
    expect(uiInternalHits("import x from '@topos/ui/surface/s.js'")).toEqual([]);
  });
});

describe('插件的数据命名空间不重叠', () => {
  /** `命名空间 -> 使用它的插件目录`。manifest 声明的 storage.dataDir 也算占用。 */
  function owners(): ReadonlyMap<string, ReadonlySet<string>> {
    const result = new Map<string, Set<string>>();
    const claim = (namespace: string, dir: string): void => {
      result.set(namespace, (result.get(namespace) ?? new Set()).add(dir));
    };
    for (const plugin of PLUGINS) {
      for (const storage of plugin.manifest.declares.storage ?? []) {
        if (storage.dataDir !== undefined) {
          claim(storage.dataDir, plugin.dir);
        }
      }
      for (const file of filesIn(path.join(plugin.root, 'src'))) {
        if (/\.[cm]?tsx?$/u.test(file)) {
          for (const namespace of namespacesIn(codeOf(file))) {
            claim(namespace, plugin.dir);
          }
        }
      }
    }
    return result;
  }

  it('同一个字面量命名空间只被一个插件占用', () => {
    const shared = new Map(
      [...owners()]
        .filter(([, dirs]) => dirs.size > 1)
        .map(([namespace, dirs]) => [namespace, [...dirs]]),
    );
    const found = new Map(
      [...shared].map(([namespace, dirs]) => [namespace, [dirs.join(' & ')]] as const),
    );
    expect(unregistered(found, SHARED_NAMESPACE_DEBT)).toEqual([]);
    expect(staleDebt(found, SHARED_NAMESPACE_DEBT)).toEqual([]);
  });

  it('提取自检：认得 userDataDocKey 与 dataDir 的字面量，不误伤变量', () => {
    expect(namespacesIn("userDataDocKey(userId, 'skills', 'state.json')")).toEqual(['skills']);
    expect(namespacesIn("layout.user(uid).dataDir('integrations')")).toEqual(['integrations']);
    expect(namespacesIn("user.dataDir('memory')")).toEqual(['memory']);
    expect(namespacesIn('user.dataDir(MEMORY_DATA_DIR_NAME)')).toEqual([]);
    expect(namespacesIn("fs.readFile('skills')")).toEqual([]);
  });

  it('已声明的存储至少有几个，说明枚举读到了 manifest', () => {
    const declared = owners();
    for (const namespace of ['memory', 'automation', 'work']) {
      expect(declared.has(namespace), namespace).toBe(true);
    }
  });
});

describe('构建链路径分类保持跨平台一致', () => {
  it.each([
    'packages/fixture/vite.surface.config.ts',
    'packages/fixture/package.json',
    'C:\\fixture\\packages\\fixture\\vite.surface.config.ts',
    'C:\\fixture\\packages\\fixture\\package.json',
  ])('识别既有构建配置：%s', (file) => {
    expect(isBuildToolingFile(file)).toBe(true);
  });
  it.each([
    'packages/fixture/src/runtime.ts',
    'C:\\fixture\\packages\\fixture\\src\\runtime.ts',
    'packages/fixture/package.json/runtime.ts',
    'packages/fixture/vite.config.ts/runtime.ts',
  ])('业务源码不因路径分隔符得到豁免：%s', (file) => {
    expect(isBuildToolingFile(file)).toBe(false);
    expect(repoLevelPathHits("import '../../tools/runtime.js'")).toEqual(['../../tools']);
  });
});
