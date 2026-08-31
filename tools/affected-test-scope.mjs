import { existsSync } from 'node:fs';
import path from 'node:path';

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
  [
    '@topos/app',
    [
      'test/tool-labels.test.ts',
      'test/kernel-plugin-registers-parity.test.ts',
      'test/user-stop-reason-single-source.test.ts',
      'test/vite-plugin-host.test.ts',
    ],
  ],
  ['@topos/builtin-plugins', ['test/ui.test.ts']],
  [
    '@topos/core',
    [
      'test/session/model-visible.test.ts',
      'test/package/command-tool-vocabulary.test.ts',
      'test/package/windows-hide.test.ts',
    ],
  ],
  ['@topos/doctor', ['test/package/single-sandbox-probe.test.ts']],
  ['topos-desktop', ['test/brand-name.test.ts', 'test/page-credentials.test.ts']],
]);
/**
 * 隔着包边界读别人资产的那几条真实消费关系，按**资产目录前缀**登记。
 *
 * 资产不扩散到运行时反向依赖，但这几条必须留着：它们全都**不报错**，漏跑的现象是
 * 消费方那份用例红在 `main` 上——而本仓没有 CI 门禁，pre-push 是唯一那道闸。
 */
const ASSET_AUDIT_TESTS = new Map([
  [
    // 界面那张镜像表逐字比对 `profession` 与整份名单，命令行的 `expert` 系列点名 researcher。
    'packages/topos-core/assets/experts/',
    [
      ['@topos/app', ['test/agent-identity.test.ts']],
      ['@topos/cli', ['test/commands/asset.test.ts']],
    ],
  ],
  [
    // 内置技能的目录名就是 `skill list` 里的那一行。
    'packages/topos-plugin-skill/assets/skills/',
    [['@topos/cli', ['test/commands/skill.test.ts']]],
  ],
  [
    // 预制专家的正文要走完六段才到模型，宿主那条用例咬着正文里的一句。
    'packages/topos-experts/assets/',
    [['@topos/host', ['test/prebuilt-expert-persona.test.ts']]],
  ],
]);
const REQUIRE_EXPLICIT_LONG_COVERAGE = new Set(['@topos/app']);
const AUTO_TARGET_TEST_PACKAGES = new Set(['@topos/app']);
const INTENTIONAL_FULL_COVERAGE_FILES = new Set([
  'packages/topos-app/vitest.config.ts',
  'packages/topos-app/src/AppSidebar.tsx',
  'packages/topos-app/src/app-sidebar.module.css',
  'packages/topos-app/src/AppTranscript.tsx',
  'packages/topos-app/src/app-transcript.module.css',
]);
const PROJECT_SKILL_PREFIXES = [
  '.agents/skills/',
  '.claude/skills/',
  '.cursor/skills/',
  '.cursor/rules/',
];
const TARGETED_TESTS_BY_FILE = new Map([
  [
    'packages/topos-app/src/plugin-ui-runtime.ts',
    ['test/plugin-ui-runtime.test.ts', 'test/plugin-bundle-installation.test.ts'],
  ],
  [
    'packages/topos-app/src/plugin-surface.ts',
    [
      'test/plugin-ui-runtime.test.ts',
      'test/plugin-surface.test.ts',
      'test/plugin-surface-module.test.ts',
      'test/plugin-surface-reconcile.test.ts',
      'test/plugin-bundle-installation.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/App.tsx',
    ['test/app.behavior.test.tsx', 'test/ui-activation-feedback.test.ts'],
  ],
  [
    'packages/topos-app/src/AgentIcon.tsx',
    ['test/agent-icon.test.tsx', 'test/presentation-render.test.tsx'],
  ],
  [
    'packages/topos-app/src/agent-icon-keys.ts',
    ['test/agent-icon.test.tsx', 'test/agent-identity.test.ts'],
  ],
  [
    'packages/topos-app/src/agent-identity.ts',
    ['test/agent-identity.test.ts', 'test/tool-labels.test.ts', 'test/agent-icon.test.tsx'],
  ],
  [
    'packages/topos-app/src/DiagnosticsCenter.tsx',
    ['test/diagnostics-center.test.tsx', 'test/diagnostics-settings.test.tsx'],
  ],
  [
    'packages/topos-app/src/presentation.ts',
    [
      'test/presentation.test.ts',
      'test/presentation-render.test.tsx',
      'test/plugin-display-vocabulary.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/ui-activation-failures.ts',
    ['test/ui-activation-feedback.test.ts', 'test/ui-activation-failures.test.ts'],
  ],
  [
    'packages/topos-app/src/ui-extensions.tsx',
    [
      'test/ui-extension-host.test.tsx',
      'test/ui-module-enable-wire.test.tsx',
      'test/agent-icon.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/use-ui-module-connections.ts',
    ['test/ui-activation-feedback.test.ts', 'test/ui-module-enable-wire.test.tsx'],
  ],
  ['packages/topos-app/src/MarkdownFence.tsx', ['test/markdown-fence.test.tsx']],
  [
    'packages/topos-app/src/MarkdownBody.tsx',
    [
      'test/markdown-fence.test.tsx',
      'test/markdown-plugins.test.tsx',
      'test/transcript-code.test.tsx',
      'test/code-copy.test.tsx',
      'test/markdown-mentions.test.tsx',
      'test/markdown-link.test.tsx',
      'test/ui-markdown.test.tsx',
      'test/collaboration-panel-markdown.test.tsx',
      'test/team-board-markdown.test.tsx',
      'test/ask-user-markdown.test.tsx',
    ],
  ],
  ['tools/affected-push-git.mjs', ['affected-tests.test.ts']],
  ['tools/affected-test-scope.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.d.mts', ['affected-tests.test.ts']],
  ['tools/affected-tests.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.test.ts', ['affected-tests.test.ts']],
  ['tools/project-skills.d.mts', ['project-skills.test.ts']],
  ['tools/project-skills.mjs', ['project-skills.test.ts']],
  ['tools/project-skills.test.ts', ['project-skills.test.ts']],
  [
    'packages/topos-app/src/moment-text.ts',
    ['test/session-replay-view.test.ts', 'test/transcript-time.test.tsx'],
  ],
  [
    'packages/topos-app/src/AppPanes.tsx',
    ['test/mcp-plugin-placement.test.tsx', 'test/app.behavior.test.tsx'],
  ],
  [
    'packages/topos-app/src/AppSettings.tsx',
    [
      'test/mcp-plugin-placement.test.tsx',
      'test/settings-frame.test.tsx',
      'test/app.behavior.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/AppShell.tsx',
    ['test/mcp-plugin-placement.test.tsx', 'test/app.behavior.test.tsx'],
  ],
  /*
   * 定时任务那一屏。**此前一条都没登记**，于是改这几个文件时本地钩子挑不出用例，
   * 只能整包回归——门禁因此在推送时才拦下来，而不是在改动当时。
   */
  [
    'packages/topos-app/src/automation-view.ts',
    [
      'test/automation-view.test.ts',
      'test/automation-pane.test.tsx',
      'test/automation-missed-runs.test.tsx',
      'test/automation-card-identity.test.tsx',
      'test/automation-stale-load.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/automation-commands.ts',
    [
      'test/automation-edit.test.ts',
      'test/automation-edit-wire.test.tsx',
      'test/automation-missed-runs.test.tsx',
      'test/automation-card-identity.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/AutomationPane.tsx',
    [
      'test/automation-pane.test.tsx',
      'test/automation-missed-runs.test.tsx',
      'test/automation-card-identity.test.tsx',
    ],
  ],
  /*
   * 从 `AutomationPane` 拆出来的那一块。**真正挑得出它的只有 `card-identity` 那一份**
   * ——变异检验实测：把这个组件整个改成 `return null`，`automation-pane` 与
   * `automation-missed-runs` 两份**照样全绿**，只有 `card-identity` 红了两条。
   * 登记一组挑不出问题的用例，等于让这道门禁在这个文件上形同虚设。
   */
  [
    'packages/topos-app/src/AutomationFacts.tsx',
    ['test/automation-card-identity.test.tsx', 'test/automation-pane.test.tsx'],
  ],
  [
    'packages/topos-app/src/AutomationEditor.tsx',
    [
      'test/automation-editor.test.tsx',
      'test/automation-editor-assets.test.tsx',
      'test/automation-menu-shape.test.tsx',
      'test/automation-missed-runs.test.tsx',
    ],
  ],
  /* 从 `AutomationEditor` 拆出来的那一块（`max-lines` 顶到了），同理。 */
  [
    'packages/topos-app/src/AutomationLifecycleNotice.tsx',
    ['test/automation-missed-runs.test.tsx', 'test/automation-editor.test.tsx'],
  ],
  /*
   * 编辑页的纯逻辑那一半（草稿形状、逐条校验、草稿 ↔ 载荷）。
   *
   * 变异检验实测（把 `intOf` 改成 `+ 1`，全包 305 份跑完）：`automation-draft` 红 8 条、
   * `automation-editor` 红 4 条、`automation-edit-wire` 红 3 条，**其余 302 份全绿**。
   * `automation-time-merge` 那一份对这个变异不红（它咬的是"落点来自插件包那个函数"，
   * 与时分怎么解析无关），但它守的正是这个文件的 import 那一行——那一行改回自己算，
   * 只有它会红，所以一并登记。
   */
  [
    'packages/topos-app/src/automation-draft.ts',
    [
      'test/automation-draft.test.ts',
      'test/automation-time-merge.test.ts',
      'test/automation-editor.test.tsx',
      'test/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 编辑页的时间原语（日期控件那两个方向、绝对时刻 → 本地字段、间隔周期与相位锚点）。
   *
   * 变异检验实测，两轮：把 `localFieldsOf` 的取值 `+ 1` → 只有 `automation-draft` 红 2 条；
   * 再把日期控件那一头、相位锚点、时区清单三处一起改坏 → `automation-date-input` 红 5、
   * `automation-draft` 红 2、`automation-editor` 红 2、`automation-edit-wire` 红 1。
   * 登记的是这四份的并集：**单挑任何一份都盖不住这个文件**。
   */
  [
    'packages/topos-app/src/automation-time.ts',
    [
      'test/automation-draft.test.ts',
      'test/automation-date-input.test.tsx',
      'test/automation-editor.test.tsx',
      'test/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 这一屏与宿主之间那条线，外加能力块开关的判定。
   *
   * 变异检验实测，两轮：把能力开关判定改成恒"开着" → `automation-capability` 红 2 条
   * （其中一条是从 `App` 打起的那一条，它守的是骨架把那张表递进来了）；把"只在这条
   * 路由上取数"改成恒真、再把"已保存"那一格改成恒假 → `automation-edit-wire` 红 3、
   * `automation-stale-load` 红 1、`automation-wire` 红 1。
   */
  [
    'packages/topos-app/src/use-automation.ts',
    [
      'test/automation-capability.test.tsx',
      'test/automation-wire.test.tsx',
      'test/automation-stale-load.test.ts',
      'test/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 用例读别人 `src` 的那张别名表。**它不是配置的小事**：指错了 vite 会静默回落到
   * `node_modules` 里的 `dist`，于是整个测试面建立在一份过期构建上（`topos-host`
   * 那一侧记着现场：在 core 的 `src` 里改坏一处判定，消费方三百多条用例全绿）。
   *
   * 变异检验实测：把 `@topos/plugin-automation` 那一格指到一个不存在的文件，
   * 16 份用例当场收集失败，而**唯一给出一条有意义断言的是
   * `automation-plugin-entry`**（它判别名指向的文件真的在）。core 那几格由
   * `core-from-src` 同形态守着，一并登记。
   */
  [
    'packages/topos-app/vitest.alias.ts',
    ['test/automation-plugin-entry.test.ts', 'test/package/core-from-src.test.ts'],
  ],
  ['packages/topos-app/src/automation-pane.module.css', ['test/automation-pane.test.tsx']],
  ['packages/topos-app/src/automation-editor.module.css', ['test/automation-editor.test.tsx']],
  ['packages/topos-app/src/mcp-center.module.css', ['test/mcp-settings.test.tsx']],
  ['packages/topos-app/src/mcp-commands.ts', ['test/mcp-commands.test.ts']],
  ['packages/topos-app/src/mcp-editor-validation.ts', ['test/mcp-editor-validation.test.ts']],
  ['packages/topos-app/src/mcp-secret-editor.tsx', ['test/mcp-secret-editor.test.ts']],
  [
    'packages/topos-app/src/McpCenter.tsx',
    ['test/mcp-center.test.ts', 'test/mcp-settings.test.tsx'],
  ],
  ['packages/topos-app/src/McpEditor.tsx', ['test/mcp-settings.test.tsx']],
  ['packages/topos-app/src/McpImporter.tsx', ['test/mcp-settings.test.tsx']],
  ['packages/topos-app/src/McpServerCard.tsx', ['test/mcp-settings.test.tsx']],
  ['packages/topos-app/src/McpServerDetail.tsx', ['test/mcp-settings.test.tsx']],
  [
    'packages/topos-app/src/settings-panel.ts',
    [
      'test/mcp-plugin-placement.test.tsx',
      'test/settings-frame.test.tsx',
      'test/app.behavior.test.tsx',
    ],
  ],
  ['packages/topos-app/src/use-mcp.ts', ['test/use-mcp.test.tsx']],
  ['packages/topos-app/src/KernelPluginRemove.tsx', ['test/kernel-plugin-revoke.test.tsx']],
  [
    'packages/topos-app/src/RemoveControl.tsx',
    [
      'test/asset-remove.test.tsx',
      'test/kernel-plugin-revoke.test.tsx',
      'test/summon-catalog-pane.test.tsx',
    ],
  ],
  ['packages/topos-app/src/kernel-plugin-pane.module.css', ['test/kernel-plugin-revoke.test.tsx']],
  [
    'packages/topos-app/src/remove-control.module.css',
    [
      'test/asset-remove.test.tsx',
      'test/kernel-plugin-revoke.test.tsx',
      'test/summon-catalog-pane.test.tsx',
    ],
  ],
]);

export const normalized = (file) => file.replaceAll('\\', '/').replace(/^\.\//, '');

export function repositoryTargetedTestsForFile(file) {
  const target = normalized(file);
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

function isWorkspaceManifest(file, workspace) {
  return normalized(file) === `${workspace.directory}/package.json`;
}

function unclassifiedFilesOf(files, workspace, workspaces) {
  return files.filter((file) => {
    const owner = ownerOf(file, workspaces);
    return (
      owner?.name === workspace.name &&
      !isDocumentationFile(file, workspace) &&
      !isWorkspaceManifest(file, workspace) &&
      !isTestFile(file, workspace) &&
      !INTENTIONAL_FULL_COVERAGE_FILES.has(file) &&
      targetedTestsForFile(file, workspace).length === 0
    );
  });
}

/** 长耗时覆盖率必须由依赖扩散或显式分类触发，禁止文件漏登记后静默回退。 */
export function longCoverageScopeProblem(files, workspaces, fullTestWorkspaceNames) {
  const paths = files.map(normalized);
  const fullAffected = new Set(fullTestWorkspaceNames(paths, workspaces));
  const problems = [];
  for (const workspace of workspaces) {
    if (!REQUIRE_EXPLICIT_LONG_COVERAGE.has(workspace.name) || !fullAffected.has(workspace.name)) {
      continue;
    }
    const unclassified = unclassifiedFilesOf(paths, workspace, workspaces);
    if (unclassified.length === 0) {
      continue;
    }
    const unclassifiedSet = new Set(unclassified);
    const remaining = paths.filter((file) => !unclassifiedSet.has(file));
    if (fullTestWorkspaceNames(remaining, workspaces).includes(workspace.name)) {
      continue;
    }
    problems.push(...unclassified);
  }
  if (problems.length === 0) {
    return null;
  }
  const fileList = [...new Set(problems)]
    .sort((left, right) => left.localeCompare(right))
    .map((file) => `- ${file}`)
    .join('\n');
  return [
    '以下文件尚未声明精确测试范围，继续会触发界面整包覆盖率，已在执行前停止：',
    fileList,
    '请在 TARGETED_TESTS_BY_FILE 中登记相关用例；确实需要完整回归时，才加入 INTENTIONAL_FULL_COVERAGE_FILES。',
  ].join('\n');
}
