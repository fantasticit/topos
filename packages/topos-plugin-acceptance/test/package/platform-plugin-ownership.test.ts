import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';

import { pluginPackages } from './support/workspace.js';

const WORKSPACE_ROOT = path.resolve(process.cwd(), '../..');
const PROTECTED_PACKAGES = [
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
const LEDGER_FILE = path.join(
  WORKSPACE_ROOT,
  'openspec/changes/topos-unified-plugin-boundary/migration-ledger.md',
);
const EXTERNAL_AGENT_PLATFORM_IDENTIFIERS = ['externalSupervisor'] as const;
/**
 * 共享 UI 的图标闭集：键是图标库自己的图标名（`workflow` 就是图标库里那枚流程箭头），
 * 属于通用视觉词汇。owner 的 manifest 稳定标识恰好与某个图标名同形时，只在这两份
 * 闭集文件里豁免；别处出现仍算残留。
 */
const ICON_VOCABULARY_FILES = [
  'packages/topos-ui/src/shared/lib/agent-identity.ts',
  'packages/topos-ui/src/shared/ui/AgentIcon.tsx',
] as const;
const IMAGE_PLUGIN_PLATFORM_PACKAGES = PROTECTED_PACKAGES.slice(0, 5);
const IMAGE_PLUGIN_IDENTIFIER_HISTORY = [
  'pickVisionModel',
  'pickImageGenModel',
  'model.vision',
  'model.set-vision',
  'model.image-gen',
  'model.set-image-gen',
  'vision-model-pick.test.tsx',
  'image-gen-model-pick.test.tsx',
  'plugins/vision/',
  'ENV_KEYS.image',
  'topos.vision',
] as const;
const IMAGE_PLUGIN_TEXT_HISTORY = [
  '图像插件',
  '图像那两个包',
  '生图插件',
  '专用生图端口',
  '识图与记忆的旧平台端口',
  '设为视觉模型',
  '设为生图模型',
  '看图 / 生图各用哪个档案',
  '图像能力是两个 workspace 包',
  '生图那几块',
  '生图、记忆注入、后台作业收场',
  '生图要 `gpt-image-1`',
] as const;
const IMAGE_PLUGIN_PATH_HISTORY = [
  'vision-model-pick.test.tsx',
  'image-gen-model-pick.test.tsx',
  'plugins/vision/',
] as const;
const IMAGE_PLUGIN_CONTEXTUAL_HISTORY = [
  {
    packageName: 'topos-app',
    pathPrefix: 'src/features/models/',
    identifier: 'defaultSize',
  },
] as const;
/**
 * 插件的图像媒体识别不回流 core。前三项是插件那张表的历史标识；第四项是任何图像文件头
 * 表都会出现的 PNG 签名字节，用来认出「换了个名字的同一张表」。
 */
const CORE_IMAGE_MEDIA_HISTORY = [
  { term: 'imageMediaTypeOf', pattern: /\bimageMediaTypeOf\b/u },
  { term: 'SUPPORTED_IMAGE_LABEL', pattern: /\bSUPPORTED_IMAGE_LABEL\b/u },
  { term: 'image-signature-table', pattern: /PNG \/ JPEG \/ GIF \/ BMP \/ WebP/u },
  { term: 'png-signature-bytes', pattern: /0x89,\s*0x50,\s*0x4e,\s*0x47/iu },
] as const;
/**
 * core 唯一一张图像文件头表：只回答「这份字节能不能内联进主模型请求」（主模型的输入模态
 * 是 core 的事实，`openspec/changes/topos-read-image-block` design §1.4）。放行按文件，
 * 且放行项必须仍然命中——表搬走了，这条豁免就该一起删。
 */
const CORE_MODEL_IMAGE_TABLE = 'packages/topos-core/src/tools/image-read.ts';
const PLUGIN_CATALOG_PAYLOAD_ROOTS = new Set(['packages/topos-desktop/src-tauri/plugin-catalog']);
/**
 * tauri-build 在编译期写出的 ACL / 权限 schema（gitignore，内容来自第三方 crate 的权限说明，
 * 例如 updater 的 “workflow”），与 `target` 一样是构建产物，不是平台源码。
 */
const TAURI_GENERATED_ROOTS = new Set(['packages/topos-desktop/src-tauri/gen']);
/**
 * 台账「已移除」owner 的冻结标识（design §23.28）。包已不在仓里，标识无法再从 manifest 派生，
 * 只能在这里冻结：插件 id、能力键、工具 / control / run / surface / 迁移来源 id，以及只为它存在过的
 * 平台侧名字（Tauri 命令与事件、Host RPC、App 存储键与广播通道）。它们与已关闭 owner 的 manifest
 * 标识并进同一次平台整树扫描。**只许增不许删**：每张表有一条长度下限，删一条必然红。
 */
const REMOVED_OWNER_IDENTIFIERS: Readonly<Record<string, readonly string[]>> = {
  '@topos/plugin-desktop-pet': [
    '@topos/plugin-desktop-pet',
    'desktop-pet',
    'desktop_pet_install',
    'desktop-pet.preferences.read',
    'desktop-pet.preferences.write',
    'desktop-pet.pets.list',
    'desktop-pet.runtime',
    'desktop-pet-settings',
    'desktop-pet-composer',
    'legacy-desktop-pet-preferences',
    'desktop-pet-owner-settings',
    'desktop.remember-pet-independent',
    'desktop-pet-visibility-request',
    'topos.desktop-pet',
    'topos.desktop-pet.snapshot',
    'set_desktop_pet_independent',
    'set_desktop_pet_visible',
    'desktop_pet_visibility_state',
    'set_desktop_pet_scale',
    'desktop_pet_geometry',
    'set_desktop_pet_position',
    'desktop_pet_cursor',
    'set_desktop_pet_hit_region',
    'set_desktop_pet_input_busy',
  ],
  /*
   * 2026-12-02 用户裁决整包删除、由本机编程助手插件替换。只冻结只属于它的标识；
   * `task-details` / `turn-footer` / `grant-row` 等界面 id 由替换它的插件沿用，不在此列。
   */
  '@topos/plugin-external-agent': [
    '@topos/plugin-external-agent',
    'external-agent',
    'TOPOS_EXTERNAL_AGENT',
    'topos.external-agent',
    'external_agent_list',
    'external_agent_dispatch',
    'external_agent_send',
    'external_agent_inspect',
    'external_agent_wait',
    'external_agent_cancel',
    'external-agent.session.bind',
    'external-agent.mentions.list',
    'external-agent.monitor.changed',
    'external-profile-check',
    'external-task-runtime',
    'external-agent-mention',
  ],
  /*
   * 2026-12-02 用户裁决整包删除（原生端口从未装配，只剩不可用的设置页）。冻结 manifest 派生的
   * 稳定标识（含裸能力键）与只为它存在过的导出名；显示名不在扫描口径内，与其他已移除 owner 一致。
   */
  '@topos/plugin-local-input': [
    '@topos/plugin-local-input',
    'local-input',
    'local-input.readiness',
    'local-input.capture.start',
    'local-input.capture.read',
    'local-input.capture.cancel',
    'local-input.handoff.insert',
    'local-input-settings',
    'local-input-scope',
    'capture-workspace',
    'mountLocalInputSettings',
    'mountCaptureWorkspace',
    'createLocalInputControl',
    'LOCAL_INPUT_NATIVE_UNAVAILABLE',
  ],
};
const REMOVED_OWNER_IDENTIFIER_FLOOR: Readonly<Record<string, number>> = {
  '@topos/plugin-desktop-pet': 24,
  '@topos/plugin-external-agent': 16,
  '@topos/plugin-local-input': 14,
};
const SKILL_OWNER_DIRECTORY = 'topos-plugin-skill';
const SKILL_IDENTIFIER_HISTORY = [
  'PLUGIN_DEV_SKILL',
  'SkillAvatarRef',
  'SkillSource',
  'SKILL_FILE_NAME',
  'USER_SKILLS_DIRNAME',
  'archive-names',
  'catalog-skills',
  'create-topos-plugin',
  'data-skill-toggle',
  '56-skills',
  'skill-catalog',
  'skillCatalog',
  'skillCatalogOf',
  'skillCapsuleOf',
  'skillId',
  'skill_install',
  'skillDirs',
  'skillNameOf',
  'skillsFollowingSummon',
  'workspaceSkillSource',
  'createNodeSkillSource',
  'unknown-skill',
  'onManageSkills',
  'expert-skills',
] as const;
const SKILL_TEXT_HISTORY = [
  {
    packageName: 'topos-core',
    terms: ['SKILL.md', 'create-topos-plugin', '自带技能', '技能'],
  },
  {
    packageName: 'topos-plugin-acceptance',
    terms: ['onManageSkills'],
  },
] as const;
const THIS_FILE = path.resolve(import.meta.filename);
const IGNORED_DIRECTORIES = new Set([
  'binaries',
  'coverage',
  'dist',
  'node_modules',
  'sidecar',
  'target',
]);
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface TextEntry {
  readonly packageName: (typeof IMAGE_PLUGIN_PLATFORM_PACKAGES)[number];
  readonly file: string;
  readonly packageRelativePath: string;
  readonly text: string;
}

interface ImageHistoryLeak {
  readonly file: string;
  readonly source: 'path' | 'text';
  readonly term: string;
}

function normalizedRelativePath(root: string, target: string): string {
  return path.relative(root, target).replaceAll('\\', '/');
}

function isTauriGeneratedPath(file: string): boolean {
  const relative = normalizedRelativePath(WORKSPACE_ROOT, file);
  return [...TAURI_GENERATED_ROOTS].some(
    (root) => relative === root || relative.startsWith(`${root}/`),
  );
}

function isPluginCatalogPayloadPath(file: string): boolean {
  const relative = normalizedRelativePath(WORKSPACE_ROOT, file);
  return [...PLUGIN_CATALOG_PAYLOAD_ROOTS].some(
    (root) => relative === root || relative.startsWith(`${root}/`),
  );
}

function textOf(file: string): string | undefined {
  const bytes = lstatSync(file).isSymbolicLink()
    ? readlinkSync(file, { encoding: 'buffer' })
    : readFileSync(file);
  if (bytes.includes(0)) {
    return undefined;
  }
  return UTF8_DECODER.decode(bytes);
}

function textFilesIn(root: string): readonly string[] {
  const files: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    if (directory === undefined) {
      continue;
    }
    const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    );
    for (const entry of entries) {
      const target = path.join(directory, entry.name);
      if (
        entry.isDirectory() &&
        !IGNORED_DIRECTORIES.has(entry.name) &&
        !isPluginCatalogPayloadPath(target) &&
        !isTauriGeneratedPath(target)
      ) {
        pending.push(target);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        files.push(target);
      }
    }
  }
  return files;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function addStringField(identifiers: Set<string>, value: unknown, key: string): void {
  const field = recordOf(value)[key];
  if (typeof field === 'string' && field !== '') {
    identifiers.add(field);
  }
}

/**
 * 全部带 `toposPlugin` manifest 的包名——**不读迁移台账**。台账只登记迁移过程中的那些包，
 * 后来新增的插件（网页访问、文档渲染……）不在里面，按台账取名单等于让新插件裸奔一轮。
 */
function ownershipPackageNames(): readonly string[] {
  const names = pluginPackages().map((plugin) => plugin.manifest.id);
  if (names.length === 0) {
    throw new Error('工作区里没有任何带 toposPlugin manifest 的包。');
  }
  return [...names].sort();
}

/** `pnpm-workspace.yaml` 的 `packages:` 列表展开成工作区包目录（只认 `x` 与 `x/*` 两种写法）。 */
function workspacePackageDirectories(root: string): readonly string[] {
  const yaml = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
  const block = /^packages:\n((?:[ \t]+-[^\n]*\n?)+)/mu.exec(yaml)?.[1] ?? '';
  const patterns = [...block.matchAll(/-\s*['"]?([^'"\s#]+)['"]?/gu)].map(
    (match) => match[1] ?? '',
  );
  return patterns.flatMap((pattern) => {
    if (!pattern.endsWith('/*')) {
      return [pattern];
    }
    const parent = pattern.slice(0, -2);
    const parentRoot = path.join(root, parent);
    return existsSync(parentRoot)
      ? readdirSync(parentRoot, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => `${parent}/${entry.name}`)
      : [];
  });
}

/** 工作区里 `package.json#name` 等于该名的包目录；不看有没有插件清单。 */
function workspacePackageNamed(root: string, packageName: string): string | undefined {
  return workspacePackageDirectories(root).find((directory) => {
    try {
      const manifest = JSON.parse(
        readFileSync(path.join(root, directory, 'package.json'), 'utf8'),
      ) as { readonly name?: unknown };
      return manifest.name === packageName;
    } catch {
      return false;
    }
  });
}

function assertRemovedOwnerAbsent(root: string, owner: string): void {
  const directory = workspacePackageNamed(root, owner);
  if (directory !== undefined) {
    throw new Error(`迁移台账标为已移除的 owner 包仍在仓里：${owner}（${directory}）。`);
  }
}

/** 台账里状态为「已移除」的 owner。 */
function removedLedgerOwners(): readonly string[] {
  const ledger = readFileSync(LEDGER_FILE, 'utf8');
  return [...ledger.matchAll(/^\| `(@topos\/[a-z0-9-]+)` .*\| 已移除 \|$/gmu)]
    .map((match) => match[1] ?? '')
    .sort();
}

function manifestDirectoryOf(packageName: string): string | undefined {
  const packagesRoot = path.join(WORKSPACE_ROOT, 'packages');
  return readdirSync(packagesRoot).find((candidate) => {
    const packageFile = path.join(packagesRoot, candidate, 'package.json');
    try {
      const manifest = parseToposPluginManifest(readFileSync(packageFile, 'utf8'));
      return manifest.id === packageName;
    } catch {
      return false;
    }
  });
}

function packageDirectoryOf(packageName: string): string {
  const directory = manifestDirectoryOf(packageName);
  if (directory === undefined) {
    throw new Error(`迁移台账声明的已关闭 owner 包不存在：${packageName}。`);
  }
  return directory;
}

function ownedIdentifiers(): readonly string[] {
  const identifiers = new Set<string>();
  for (const packageName of ownershipPackageNames()) {
    const directory = packageDirectoryOf(packageName);
    const manifest = parseToposPluginManifest(
      readFileSync(path.join(WORKSPACE_ROOT, 'packages', directory, 'package.json'), 'utf8'),
    );
    identifiers.add(manifest.id);
    identifiers.add(manifest.capability.key);
    if (manifest.capability.environmentKey !== undefined) {
      identifiers.add(manifest.capability.environmentKey);
    }
    for (const slot of manifest.capability.modelSlots) {
      addStringField(identifiers, slot, 'key');
    }
    for (const [kind, declarations] of Object.entries(manifest.declares)) {
      /*
       * 品牌图标的 id 是品牌词（claude / codex / gemini），不是稳定标识：它们归中性词门禁
       * （`platform-neutral-vocabulary`）管，那里能分辨「模型家族名」与「智能体产品名」。
       */
      /*
       * 消费的槽是**提供方**的标识（形如 `<提供方>.executors`），不是消费方自己的：关闭消费方
       * 不该把提供方仍合法存在于平台里的样本算成消费方的残留。
       */
      if (kind === 'consumedSlots' || kind === 'brandIcons' || !Array.isArray(declarations)) {
        continue;
      }
      for (const declaration of declarations) {
        if (typeof declaration === 'string' && declaration !== '') {
          identifiers.add(declaration);
        } else {
          addStringField(identifiers, declaration, 'id');
          addStringField(identifiers, declaration, 'key');
        }
      }
    }
    for (const source of manifest.migration?.legacySources ?? []) {
      for (const selector of source.selectors) {
        const finalSegment = selector
          .split('/')
          .at(-1)
          ?.replaceAll('~1', '/')
          .replaceAll('~0', '~');
        if (
          finalSegment !== undefined &&
          (finalSegment.endsWith('Id') || finalSegment.includes('.') || finalSegment.includes(':'))
        ) {
          identifiers.add(finalSegment);
        }
      }
    }
  }
  return [...identifiers].sort();
}

function skillOwnerIdentifiers(): readonly string[] {
  const manifest = parseToposPluginManifest(
    readFileSync(
      path.join(WORKSPACE_ROOT, 'packages', SKILL_OWNER_DIRECTORY, 'package.json'),
      'utf8',
    ),
  );
  return [manifest.id, ...SKILL_IDENTIFIER_HISTORY];
}

function escaped(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** 图标闭集从源码字面量读出，不 import 共享 UI（门禁不该依赖被检查的那一方）。 */
function iconVocabulary(): ReadonlySet<string> {
  const source = readFileSync(path.join(WORKSPACE_ROOT, ICON_VOCABULARY_FILES[0]), 'utf8');
  const list = /export const AGENT_ICON_KEYS = \[([\s\S]*?)\] as const;/u.exec(source)?.[1];
  if (list === undefined) {
    throw new Error('共享 UI 图标闭集的形状变了，豁免读取需要同步。');
  }
  return new Set([...list.matchAll(/'([a-z0-9-]+)'/gu)].map((match) => match[1] ?? ''));
}

/**
 * 与 owner 稳定标识同形的**通用技术词**，只在列出的那一个文件里、只对那一个词豁免。
 * 别处出现仍算残留；这张表只许为「这个词在这里不是那块能力」逐条举证地加。
 */
const GENERIC_WORD_EXEMPTIONS: readonly { readonly file: string; readonly word: string }[] = [
  // 沙箱「不做资源配额」那条门禁列举的 cgroup 资源键（`memory=`），说的是内存配额，不是记忆能力。
  { file: 'packages/topos-core/test/exec/no-network-or-quota.test.ts', word: 'memory' },
  /*
   * 专家包清单的 `expertType: team` 是第三方资产格式（design §23.4 / §18）：core 的解析 / 名册 / 物化与它们
   * 自己的用例必然出现这个词，平台只经 `expertPackageShapeOf` 把它映射为「一组」，不是 Team 插件的能力键。
   * 与 `team-platform-domain-bytes` 的 `ASSET_FORMAT_ALLOWLIST` 逐文件一致。
   */
  { file: 'packages/topos-core/src/expert/package.ts', word: 'team' },
  { file: 'packages/topos-core/test/expert/package.test.ts', word: 'team' },
  { file: 'packages/topos-core/test/expert/roster.test.ts', word: 'team' },
  { file: 'packages/topos-core/test/expert/package-avatar.test.ts', word: 'team' },
  { file: 'packages/topos-core/test/node/expert-package.test.ts', word: 'team' },
  { file: 'packages/topos-core/test/composition/expert-package-definitions.test.ts', word: 'team' },
  { file: 'packages/topos-core/test/protocol/summon.test.ts', word: 'team' },
  /*
   * 上下文溢出短语表的出处列：`gemini / vertex 兼容层` 记的是这条报错措辞来自哪一家**模型供应商**的接口。
   * 模型供应商是平台模型层自己支持的通用概念，不是 External Agent 插件的知识——它与插件 brandIcons 的
   * `gemini` 撞名只是同一个产品名出现在两个互不相干的语境里。只对这一个文件、这一个词豁免。
   */
  { file: 'packages/topos-core/src/model/overflow.ts', word: 'gemini' },
  /*
   * 已移除的桌宠独立运行 RPC（design §23.28）：Host 用例按名调用它、断言它以未知方法被拒——
   * 这是防回流的反向断言本身，不是残留。只对这一个文件、这一个名字豁免。
   */
  {
    file: 'packages/topos-host/test/control-desktop-rpc.test.ts',
    word: 'desktop.remember-pet-independent',
  },
];

/**
 * 与某个插件能力键同形、在平台里**到处都是通常词义**的词，按词豁免（不分文件）。同样必须仍然命中。
 * 判据与逐文件那张表一样：没装该插件它还成立吗。
 */
const GENERIC_WORDS_ANYWHERE: Readonly<Record<string, string>> = {
  web: '通用技术词：web 流、`apps/web` 目录、「web 版」；平台没有任何一处指网页访问插件。',
};

function genericWordExempt(relativePath: string, identifier: string): boolean {
  const normalized = relativePath.replaceAll('\\', '/');
  if (identifier in GENERIC_WORDS_ANYWHERE) {
    return true;
  }
  return GENERIC_WORD_EXEMPTIONS.some(
    (entry) => entry.file === normalized && entry.word === identifier,
  );
}

function iconVocabularyExempt(
  relativePath: string,
  identifier: string,
  iconKeys: ReadonlySet<string>,
): boolean {
  const normalized = relativePath.replaceAll('\\', '/');
  return (
    (ICON_VOCABULARY_FILES as readonly string[]).includes(normalized) && iconKeys.has(identifier)
  );
}

function containsIdentifier(text: string, identifier: string): boolean {
  if (/^[A-Za-z0-9_-]+$/u.test(identifier)) {
    return new RegExp(`(?<![A-Za-z0-9_@-])${escaped(identifier)}(?![A-Za-z0-9_-])`, 'u').test(text);
  }
  return text.includes(identifier);
}

function pathContainsHistory(relativePath: string, term: string): boolean {
  const normalized = `/${relativePath.replaceAll('\\', '/')}`;
  if (term.endsWith('/')) {
    return normalized.includes(`/${term}`);
  }
  return normalized.endsWith(`/${term}`) || normalized.includes(`/${term}/`);
}

function imagePluginLeaksOf(entries: readonly TextEntry[]): readonly ImageHistoryLeak[] {
  const generalTerms = [...IMAGE_PLUGIN_IDENTIFIER_HISTORY, ...IMAGE_PLUGIN_TEXT_HISTORY];
  return entries.flatMap((entry) => {
    if (isPluginCatalogPayloadPath(path.join(WORKSPACE_ROOT, entry.file))) {
      return [];
    }
    const pathLeaks = IMAGE_PLUGIN_PATH_HISTORY.filter((term) =>
      pathContainsHistory(entry.packageRelativePath, term),
    ).map((term) => ({ file: entry.file, source: 'path' as const, term }));
    const textLeaks = generalTerms
      .filter((term) => entry.text.includes(term))
      .map((term) => ({ file: entry.file, source: 'text' as const, term }));
    const contextualLeaks = IMAGE_PLUGIN_CONTEXTUAL_HISTORY.filter(
      ({ packageName, pathPrefix, identifier }) =>
        entry.packageName === packageName &&
        entry.packageRelativePath.startsWith(pathPrefix) &&
        containsIdentifier(entry.text, identifier),
    ).map(({ identifier }) => ({
      file: entry.file,
      source: 'text' as const,
      term: identifier,
    }));
    return [...pathLeaks, ...textLeaks, ...contextualLeaks];
  });
}

function imagePluginPlatformEntries(): readonly TextEntry[] {
  return IMAGE_PLUGIN_PLATFORM_PACKAGES.flatMap((packageName) => {
    const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
    return textFilesIn(root).map((file) => ({
      packageName,
      file: normalizedRelativePath(WORKSPACE_ROOT, file),
      packageRelativePath: normalizedRelativePath(root, file),
      text: textOf(file) ?? '',
    }));
  });
}

describe('已迁移插件的平台零侵入门禁', () => {
  it('平台包不复制任何随仓插件的 manifest 稳定标识（按 manifest 枚举，不读台账）', () => {
    const identifiers = [
      ...new Set([...ownedIdentifiers(), ...Object.values(REMOVED_OWNER_IDENTIFIERS).flat()]),
    ];
    const iconKeys = iconVocabulary();
    const leaks = PROTECTED_PACKAGES.flatMap((packageName) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root).flatMap((file) => {
        const text = textOf(file);
        if (text === undefined) {
          return [];
        }
        const relative = path.relative(WORKSPACE_ROOT, file);
        return identifiers
          .filter((identifier) => !iconVocabularyExempt(relative, identifier, iconKeys))
          .filter((identifier) => !genericWordExempt(relative, identifier))
          .filter((identifier) => containsIdentifier(text, identifier))
          .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
      });
    });

    const summary = [...new Set(leaks.map((leak) => leak.identifier))].sort().map((identifier) => {
      const matching = leaks.filter((leak) => leak.identifier === identifier);
      return {
        identifier,
        count: matching.length,
        firstFile: matching[0]?.file,
      };
    });
    expect(summary, `共发现 ${leaks.length} 处 ledger 已关闭 owner 标识残留。`).toEqual([]);
  });

  it('台账每个「已移除」owner 都有冻结标识表，表只许增不许删，且包确实不在仓里', () => {
    const owners = removedLedgerOwners();
    for (const owner of owners) {
      assertRemovedOwnerAbsent(WORKSPACE_ROOT, owner);
    }
    expect(owners.length).toBeGreaterThan(0);
    expect(Object.keys(REMOVED_OWNER_IDENTIFIERS).sort()).toEqual(owners);
    expect(Object.keys(REMOVED_OWNER_IDENTIFIER_FLOOR).sort()).toEqual(owners);
    for (const owner of owners) {
      const list = REMOVED_OWNER_IDENTIFIERS[owner] ?? [];
      expect(list).toContain(owner);
      expect(new Set(list).size).toBe(list.length);
      expect(list.length).toBeGreaterThanOrEqual(REMOVED_OWNER_IDENTIFIER_FLOOR[owner] ?? Infinity);
    }
  });

  it('「已移除」按工作区 package.json 的 name 判定，不依赖插件清单', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-removed-owner-'));
    try {
      writeFileSync(
        path.join(root, 'pnpm-workspace.yaml'),
        'packages:\n  - packages/*\n  - tools\n',
      );
      mkdirSync(path.join(root, 'packages', 'gone'), { recursive: true });
      mkdirSync(path.join(root, 'tools'));
      writeFileSync(
        path.join(root, 'tools', 'package.json'),
        JSON.stringify({ name: '@topos/tools' }),
      );
      expect(() => assertRemovedOwnerAbsent(root, '@topos/plugin-gone')).not.toThrow();
      writeFileSync(
        path.join(root, 'packages', 'gone', 'package.json'),
        JSON.stringify({ name: '@topos/plugin-gone' }),
      );
      expect(() => assertRemovedOwnerAbsent(root, '@topos/plugin-gone')).toThrow('仍在仓里');
      expect(() => assertRemovedOwnerAbsent(root, '@topos/tools')).toThrow('仍在仓里');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('通用技术词豁免只在列出的文件里、只对列出的那个词生效', () => {
    const [entry] = GENERIC_WORD_EXEMPTIONS;
    expect(entry === undefined ? false : genericWordExempt(entry.file, entry.word)).toBe(true);
    expect(entry === undefined ? true : genericWordExempt(entry.file, `${entry.word}_write`)).toBe(
      false,
    );
    expect(
      entry === undefined
        ? true
        : genericWordExempt('packages/topos-core/src/index.ts', entry.word),
    ).toBe(false);
  });

  /*
   * **每一条豁免都必须仍然命中**：文件已删或那个词已不在文件里，这条豁免就是失效项——
   * 留着它，以后有人在同一路径新建文件写下同一个词会被静默放行。与 `KNOWN_APP_DEBT`、
   * `ASSET_FORMAT_ALLOWLIST` 一样，这张表只许随证据缩短。
   */
  it('通用技术词豁免每一条都仍指向存在的文件且仍含那个词', () => {
    const stale = GENERIC_WORD_EXEMPTIONS.filter(({ file, word }) => {
      const full = path.join(WORKSPACE_ROOT, file);
      if (!existsSync(full)) {
        return true;
      }
      return !containsIdentifier(readFileSync(full, 'utf8'), word);
    });
    expect(stale).toEqual([]);
  });

  it('按词豁免的通用词每一条都仍是 manifest 标识、且仍在平台里出现', () => {
    const owned = new Set(ownedIdentifiers());
    const stale = Object.keys(GENERIC_WORDS_ANYWHERE).filter((word) => {
      if (!owned.has(word)) {
        return true;
      }
      return !PROTECTED_PACKAGES.some((packageName) =>
        textFilesIn(path.join(WORKSPACE_ROOT, 'packages', packageName)).some((file) =>
          containsIdentifier(textOf(file) ?? '', word),
        ),
      );
    });
    expect(stale).toEqual([]);
  });

  it('manifest 枚举覆盖全部插件：没有任何一个带 toposPlugin 的包落在名单外', () => {
    const names = new Set(ownershipPackageNames());
    const all = pluginPackages().map((plugin) => plugin.manifest.id);
    expect(all.filter((name) => !names.has(name))).toEqual([]);
    for (const name of ['@topos/plugin-web', '@topos/plugin-document-render']) {
      expect(names.has(name), name).toBe(true);
    }
    expect(PROTECTED_PACKAGES).toContain('topos-doctor');
  });

  it('图标名豁免只在两份闭集文件里、只对图标名生效', () => {
    const iconKeys = iconVocabulary();
    const [identityFile] = ICON_VOCABULARY_FILES;

    expect(iconKeys.has('workflow')).toBe(true);
    expect(iconVocabularyExempt(identityFile, 'workflow', iconKeys)).toBe(true);
    expect(iconVocabularyExempt(identityFile, 'workflow_load', iconKeys)).toBe(false);
    expect(
      iconVocabularyExempt(
        'packages/topos-ui/src/shared/lib/process-names.ts',
        'workflow',
        iconKeys,
      ),
    ).toBe(false);
  });

  it('通用进程监管注入口不以外部 Agent 领域命名', () => {
    const leaks = PROTECTED_PACKAGES.flatMap((packageName) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root).flatMap((file) => {
        const text = textOf(file);
        if (text === undefined) {
          return [];
        }
        return EXTERNAL_AGENT_PLATFORM_IDENTIFIERS.filter((identifier) =>
          containsIdentifier(text, identifier),
        ).map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
      });
    });

    expect(leaks).toEqual([]);
  });

  it('五平台整树不保留图像插件的历史标识或领域语义', () => {
    const leaks = imagePluginLeaksOf(imagePluginPlatformEntries());

    expect(leaks, `共发现 ${leaks.length} 处图像插件历史语义残留。`).toEqual([]);
  });

  it('图像历史门禁同时检查规范化路径与正文，并只豁免精确 catalog payload root', () => {
    const entries: readonly TextEntry[] = [
      {
        packageName: 'topos-app',
        file: 'packages/topos-app/test/vision-model-pick.test.tsx',
        packageRelativePath: 'test/vision-model-pick.test.tsx',
        text: '',
      },
      {
        packageName: 'topos-host',
        file: 'packages/topos-host/plugins/vision/index.ts',
        packageRelativePath: 'plugins/vision/index.ts',
        text: '',
      },
      {
        packageName: 'topos-cli',
        file: 'packages/topos-cli/src/synthetic.ts',
        packageRelativePath: 'src/synthetic.ts',
        text: 'pickImageGenModel',
      },
      {
        packageName: 'topos-desktop',
        file: 'packages/topos-desktop/src-tauri/plugin-catalog/plugins/vision/index.ts',
        packageRelativePath: 'src-tauri/plugin-catalog/plugins/vision/index.ts',
        text: 'pickImageGenModel',
      },
    ];

    expect(imagePluginLeaksOf(entries)).toEqual([
      {
        file: 'packages/topos-app/test/vision-model-pick.test.tsx',
        source: 'path',
        term: 'vision-model-pick.test.tsx',
      },
      {
        file: 'packages/topos-host/plugins/vision/index.ts',
        source: 'path',
        term: 'plugins/vision/',
      },
      {
        file: 'packages/topos-cli/src/synthetic.ts',
        source: 'text',
        term: 'pickImageGenModel',
      },
    ]);
  });

  it('defaultSize 只在旧模型中心结构中属于图像插件历史语义', () => {
    const entries: readonly TextEntry[] = [
      {
        packageName: 'topos-app',
        file: 'packages/topos-app/src/features/layout/geometry.ts',
        packageRelativePath: 'src/features/layout/geometry.ts',
        text: 'const defaultSize = 16;',
      },
      {
        packageName: 'topos-app',
        file: 'packages/topos-app/src/features/models/profile.ts',
        packageRelativePath: 'src/features/models/profile.ts',
        text: "const profile = { defaultSize: '1024x1024' };",
      },
      {
        packageName: 'topos-app',
        file: 'packages/topos-app/src/features/models/layout.ts',
        packageRelativePath: 'src/features/models/layout.ts',
        text: 'const defaultSized = true;',
      },
    ];

    expect(imagePluginLeaksOf(entries)).toEqual([
      {
        file: 'packages/topos-app/src/features/models/profile.ts',
        source: 'text',
        term: 'defaultSize',
      },
    ]);
  });

  it('整树扫描读取常见文本资产而不依赖扩展名白名单', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-image-history-'));
    const extensions = ['txt', 'jsonl', 'svg', 'plist', 'py', 'go'];
    try {
      for (const extension of extensions) {
        writeFileSync(path.join(root, `fixture.${extension}`), 'pickImageGenModel', 'utf8');
      }
      writeFileSync(path.join(root, 'binary.bin'), Buffer.from([0, 1, 2, 3]));
      const entries = textFilesIn(root).flatMap((file): readonly TextEntry[] => {
        const text = textOf(file);
        return text === undefined
          ? []
          : [
              {
                packageName: 'topos-core',
                file: `packages/topos-core/${path.basename(file)}`,
                packageRelativePath: path.basename(file),
                text,
              },
            ];
      });

      const leaks = [...imagePluginLeaksOf(entries)].sort((left, right) =>
        left.file.localeCompare(right.file),
      );
      const expected = extensions
        .map((extension) => ({
          file: `packages/topos-core/fixture.${extension}`,
          source: 'text' as const,
          term: 'pickImageGenModel',
        }))
        .sort((left, right) => left.file.localeCompare(right.file));
      expect(leaks).toEqual(expected);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('无 NUL 文件的非法 UTF-8 会令扫描失败，合法 replacement character 不会藏匿标识', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-image-history-utf8-'));
    try {
      const invalid = path.join(root, 'invalid.bin');
      const replacement = path.join(root, 'replacement.txt');
      writeFileSync(
        invalid,
        Buffer.concat([Buffer.from([0xff]), Buffer.from('pickImageGenModel', 'utf8')]),
      );
      writeFileSync(replacement, '\uFFFD pickImageGenModel', 'utf8');

      expect(() => textOf(invalid)).toThrow();
      expect(textOf(replacement)).toBe('\uFFFD pickImageGenModel');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('symlink 的名称与目标字符串会被审计，但不会跟随读取目标正文', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-image-history-symlink-'));
    try {
      const ignored = path.join(root, 'dist');
      mkdirSync(ignored);
      writeFileSync(path.join(ignored, 'owner.txt'), 'pickImageGenModel', 'utf8');
      symlinkSync('dist/owner.txt', path.join(root, 'neutral-link'));
      symlinkSync('neutral-target', path.join(root, 'vision-model-pick.test.tsx'));
      symlinkSync('pickImageGenModel', path.join(root, 'owner-target'));

      const entries = textFilesIn(root).map((file): TextEntry => ({
        packageName: 'topos-core',
        file: `packages/topos-core/${path.basename(file)}`,
        packageRelativePath: path.basename(file),
        text: textOf(file) ?? '',
      }));

      expect(imagePluginLeaksOf(entries)).toEqual([
        {
          file: 'packages/topos-core/owner-target',
          source: 'text',
          term: 'pickImageGenModel',
        },
        {
          file: 'packages/topos-core/vision-model-pick.test.tsx',
          source: 'path',
          term: 'vision-model-pick.test.tsx',
        },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('core 只认主模型请求可内联的格式；插件的图像媒体识别不回流 core', () => {
    const sourceRoot = path.join(WORKSPACE_ROOT, 'packages/topos-core/src');
    const publicEntry = path.join(sourceRoot, 'index.ts');
    const publicText = textOf(publicEntry) ?? '';
    const exported = CORE_IMAGE_MEDIA_HISTORY.filter(({ pattern }) => pattern.test(publicText)).map(
      ({ term }) => ({ file: normalizedRelativePath(WORKSPACE_ROOT, publicEntry), term }),
    );
    const sourceLeaks = textFilesIn(sourceRoot)
      .filter((file) => /\.[cm]?tsx?$/u.test(file))
      .flatMap((file) => {
        const text = textOf(file);
        if (text === undefined) {
          return [];
        }
        return CORE_IMAGE_MEDIA_HISTORY.filter(({ pattern }) => pattern.test(text)).map(
          ({ term }) => ({ file: normalizedRelativePath(WORKSPACE_ROOT, file), term }),
        );
      });
    const allowed = sourceLeaks.filter((leak) => leak.file === CORE_MODEL_IMAGE_TABLE);

    expect([
      ...exported,
      ...sourceLeaks.filter((leak) => leak.file !== CORE_MODEL_IMAGE_TABLE),
    ]).toEqual([]);
    // 放行项必须仍然命中，且只因签名字节命中——插件那几个历史名字在这里同样不许出现。
    expect(allowed.map((leak) => leak.term)).toEqual(['png-signature-bytes']);
  });

  it('Skill 尚待复审时，历史标识与注释/字符串领域语义仍保持零侵入', () => {
    const identifiers = skillOwnerIdentifiers();
    const identifierLeaks = PROTECTED_PACKAGES.flatMap((packageName) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root).flatMap((file) => {
        const text = textOf(file);
        if (text === undefined) {
          return [];
        }
        return identifiers
          .filter((identifier) => containsIdentifier(text, identifier))
          .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
      });
    });
    const semanticLeaks = SKILL_TEXT_HISTORY.flatMap(({ packageName, terms }) => {
      const root = path.join(WORKSPACE_ROOT, 'packages', packageName);
      return textFilesIn(root)
        .filter((file) => path.resolve(file) !== THIS_FILE)
        .flatMap((file) => {
          const text = textOf(file);
          if (text === undefined) {
            return [];
          }
          return terms
            .filter((term) => text.includes(term))
            .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
        });
    });

    expect([...identifierLeaks, ...semanticLeaks]).toEqual([]);
  });
});
