import { existsSync } from 'node:fs';
import path from 'node:path';

import { TARGETED_TEST_ENTRIES } from './affected-test-targets.mjs';

/**
 * 随包分发的资产目录：内置提示词节的正文、内置技能与预制专家的整棵资产树。
 *
 * **它们不进本仓的加载链**——没有一行被 `import()`，改它们不会改变任何下游包里
 * 本仓代码的行为，因此不走运行时反向依赖那条扩散（那条按 `import` 关系画）。
 * 注意这**不等于说它们是纯数据**：`packages/topos-experts/assets/` 下有两百多个
 * 可执行源文件，由**模型**经 `Bash` 跑起来（那笔明知的代价摊在 `topos-experts`
 * 的 `src/index.ts` 上）。真正咬着资产内容的是 `ASSET_AUDIT_TESTS` 那几份用例，
 * 它们隔着包边界读盘或逐字比对正文，靠下面那张表单独带出来。
 *
 * 这两个目录之外的 Markdown 一律按说明文档处理。
 */
const RUNTIME_ASSET_DIRECTORIES = ['prompts/', 'assets/'];
/**
 * 隔着包边界读别人**源码**的审计用例，按消费方登记。资产那条走下面的
 * `ASSET_AUDIT_TESTS`，两张表在 `auditTestsByConsumer` 里合并成同一份定向清单。
 */
export const SOURCE_AUDIT_TESTS = new Map([
  ['@topos/app', ['test/integration/vite-plugin-host.test.ts']],
  [
    '@topos/core',
    [
      'test/session/model-visible.test.ts',
      'test/package/command-tool-vocabulary.test.ts',
      'test/package/windows-hide.test.ts',
    ],
  ],
  ['@topos/doctor', ['test/package/single-sandbox-probe.test.ts']],
  ['topos-desktop', ['test/page-credentials.test.ts']],
]);

/** 仓库里直接读其他包源码的审计测试；这些不是发布依赖。 */
export function isSourceAuditFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  const productionSource =
    relative.startsWith('src/') ||
    (workspace.name === '@topos/app' && relative === 'vite-plugin-host.ts');
  return productionSource && /\.tsx?$/u.test(relative);
}

export function sourceAuditDependencies(consumer, workspaceNames, packageSourceNames) {
  const internal = [...workspaceNames];
  if (consumer === '@topos/app') {
    return internal.filter(
      (name) =>
        name === '@topos/core' ||
        name === '@topos/cli' ||
        name === '@topos/host' ||
        name.startsWith('@topos/plugin-'),
    );
  }
  if (consumer === '@topos/core') {
    return [...packageSourceNames].filter((name) => name !== '@topos/core');
  }
  if (consumer === '@topos/doctor') {
    return [...packageSourceNames].filter(
      (name) => name !== '@topos/core' && name !== '@topos/doctor',
    );
  }
  if (consumer === 'topos-desktop') {
    return internal.filter((name) => name === '@topos/app');
  }
  return [];
}

/** 验收包的 package 目录含所有跨包边界扫描；新用例自动入选。 */
const PLUGIN_BOUNDARY_TESTS = ['test/package'];
const PLATFORM_DIRECTORIES = new Set([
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
]);

export const isPlatformDirectory = (directory) =>
  PLATFORM_DIRECTORIES.has(path.basename(directory));

export function pluginBoundaryAuditTestsOf(files, workspaces) {
  const changed = files.map(normalized).some((file) => {
    if (file === 'distribution/topos-plugin-bundles.json') {
      return true;
    }
    const owner = ownerOf(file, workspaces);
    return owner?.isPlugin === true || owner?.isPlatform === true;
  });
  return changed ? new Map([['@topos/plugin-acceptance', PLUGIN_BOUNDARY_TESTS]]) : new Map();
}
/**
 * 隔着包边界读别人资产的那几条真实消费关系，按**资产目录前缀**登记。
 *
 * 资产不扩散到运行时反向依赖，但这几条必须留着：它们全都**不报错**，漏跑的现象是
 * 消费方那份用例红在 `main` 上——而本仓没有 CI 门禁，pre-push 是唯一那道闸。
 */
const ASSET_AUDIT_TESTS = new Map([
  [
    // 命令行的专家目录读取内置资产。
    'packages/topos-core/assets/experts/',
    [['@topos/cli', ['test/commands/asset.test.ts']]],
  ],
  [
    // 内置技能的目录名就是 `skill list` 里的那一行。
    'packages/topos-plugin-skill/assets/skills/',
    [['@topos/plugin-acceptance', ['test/cli/skill-command-wire.test.ts']]],
  ],
  [
    // 预制专家的正文要走完六段才到模型，宿主那条用例咬着正文里的一句。
    'packages/topos-experts/assets/',
    [['@topos/plugin-acceptance', ['test/host/prebuilt-expert-persona.test.ts']]],
  ],
  [
    // 构建指纹决定桌面打包是否能够复用已构建的产物。
    'tools/build-fingerprint.mjs',
    [['topos-desktop', ['test/incremental-build.test.ts']]],
  ],
]);
const AUTO_TARGET_TEST_PACKAGES = new Set(['@topos/app', '@topos/ui']);
const PROJECT_SKILL_PREFIXES = [
  '.agents/skills/',
  '.claude/skills/',
  '.cursor/skills/',
  '.cursor/rules/',
];
const REPOSITORY_TARGETED_TESTS = new Map([['.husky/pre-push', ['affected-tests.test.ts']]]);

/** 登记表里重复了的键。**导出给用例钉住**，与下面那道加载期自检同一个函数。 */
export function duplicatedTargetKeys(entries) {
  const keys = entries.map(([file]) => file);
  return [...new Set(keys.filter((file, index) => keys.indexOf(file) !== index))];
}

/*
 * **`new Map([...])` 遇到重复键是后来者胜、且一声不吭。**
 *
 * 重复键会把前一条规则覆盖掉。
 * 靠前那条连同它上面整段判据论证从落地起就是死的，表上写着 25 份用例，实际读出来 4 份，
 * 而**整个测试面都看不见**：Map 一构造完就没有「重复」这回事了。
 *
 * 这不是假想：本分支落地时 `AppComposer.tsx` 与 `ComposerDock.tsx` 就正这么躺着，是
 * 评审逐条数出来的。判据落在构造之前，且模块加载时就抛。
 */
const duplicatedTargets = duplicatedTargetKeys(TARGETED_TEST_ENTRIES);
if (duplicatedTargets.length > 0) {
  throw new Error(
    `TARGETED_TESTS_BY_FILE 有重复键：${duplicatedTargets.join('、')}。` +
      `new Map 会静默让后者胜出，靠前那条（连同它的注释）会变成死代码；请合并成一条。`,
  );
}
const TARGETED_TESTS_BY_FILE = new Map(TARGETED_TEST_ENTRIES);

export const normalized = (file) => file.replaceAll('\\', '/').replace(/^\.\//, '');

export function repositoryTargetedTestsForFile(file) {
  const target = normalized(file);
  const configured = REPOSITORY_TARGETED_TESTS.get(target);
  if (configured) {
    return configured;
  }
  return PROJECT_SKILL_PREFIXES.some((prefix) => target.startsWith(prefix))
    ? ['project-skills.test.ts']
    : [];
}

export function ownerOf(file, workspaces) {
  const target = normalized(file);
  return [...workspaces]
    .sort((left, right) => right.directory.length - left.directory.length)
    .find(({ directory }) => target === directory || target.startsWith(`${directory}/`));
}

export function isTestFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return relative.startsWith('test/') || /\.(?:test|spec)\.tsx?$/u.test(relative);
}

function isRunnableTestFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return /\.(?:test|spec)\.tsx?$/u.test(relative);
}

export function targetedTestsForFile(file, workspace) {
  const target = normalized(file);
  const configured = TARGETED_TESTS_BY_FILE.get(target);
  if (workspace.absoluteDirectory && isTestFile(target, workspace)) {
    const relative = target.slice(workspace.directory.length + 1);
    if (!existsSync(path.join(workspace.absoluteDirectory, relative))) {
      return [];
    }
  }
  if (configured) {
    return configured;
  }
  if (AUTO_TARGET_TEST_PACKAGES.has(workspace.name) && isRunnableTestFile(target, workspace)) {
    return [target.slice(workspace.directory.length + 1)];
  }
  return [];
}

/** 本次改到的资产，被别的包哪几份用例读着：消费方 → 该跑的定向用例。 */
export function assetAuditTestsOf(files) {
  const byConsumer = new Map();
  for (const file of files.map(normalized)) {
    for (const [prefix, consumers] of ASSET_AUDIT_TESTS) {
      if (!file.startsWith(prefix)) {
        continue;
      }
      for (const [consumer, tests] of consumers) {
        const selected = byConsumer.get(consumer) ?? new Set();
        for (const test of tests) {
          selected.add(test);
        }
        byConsumer.set(consumer, selected);
      }
    }
  }
  return new Map([...byConsumer].map(([consumer, tests]) => [consumer, [...tests]]));
}

/** 包内的随包资产：改动只跑所属包与上面那张表带出的定向用例，不扩散到运行时反向依赖。 */
export function isRuntimeAssetFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return RUNTIME_ASSET_DIRECTORIES.some((directory) => relative.startsWith(directory));
}

const TEST_RUNNER_CONFIG =
  /^(?:vitest(?:\.[\w-]+)*\.(?:config|workspace)\.[cm]?[jt]s|eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.[\w]+)?)$/u;

/**
 * 开发期配置文件：只影响本包自己的用例或检查，不进入产物，也不进入任何下游包的加载链。
 *
 * 保守范围：测试运行器配置（`vitest*.config.*` / `vitest.*.workspace.*`）、包内 eslint 配置，
 * 以及 `tsconfig.json`——**仅当包内 `tsconfig.build.json` 自己声明了 `compilerOptions.paths`（覆盖开发期别名），且本次推送里
 * 它只改了 `compilerOptions.paths`**（由推送流程比对 base / head 后打 `tsconfigPathsOnly`）。
 * `tsconfig.build.json` 继承它，target / module / strict 等任何其它键一变都会改 dist，
 * 整文件新增或删除、解析失败同理，一律按生产改动。`tsconfig.build.json`、`vite.*.config.*`
 * （surface 产物）、`package.json` 也不在此列。
 */
export function isDevelopmentConfigFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  if (relative === 'tsconfig.json') {
    return workspace.buildOverridesPaths === true && workspace.tsconfigPathsOnly === true;
  }
  return TEST_RUNNER_CONFIG.test(relative);
}

/**
 * 纯说明文档：不触发任何用例。
 * 判据是「谁都不读它」——资产目录里的正文有用例守着，测试目录里的 Markdown 是夹具，
 * 两者都不算文档。
 */
export function isDocumentationFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  if (!relative.endsWith('.md')) {
    return false;
  }
  return !isTestFile(file, workspace) && !isRuntimeAssetFile(file, workspace);
}

/** 根依赖配置或无法归属的清单变化无法局部推断，保留完整回归。 */
export function requiresEveryWorkspace(paths, workspaces) {
  const globalFiles = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']);
  return paths.some(
    (file) =>
      globalFiles.has(file) || (file.endsWith('/package.json') && !ownerOf(file, workspaces)),
  );
}
