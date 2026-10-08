import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const APP_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-app');
const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules']);
const WORK_OWNER_PATTERN = /@topos\/plugin-work(?!flow)|topos-plugin-work(?!flow)/gu;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface OwnershipLeak {
  readonly file: string;
  readonly line: number;
  readonly source: 'path' | 'text';
  readonly token: string;
}

function filesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return IGNORED_DIRECTORIES.has(entry.name) ? [] : filesIn(target);
    }
    return entry.isFile() ? [target] : [];
  });
}

function normalizedRelativePath(root: string, target: string): string {
  return path.relative(root, target).replaceAll('\\', '/');
}

function textOf(file: string): string | undefined {
  const bytes = readFileSync(file);
  if (bytes.includes(0)) {
    return undefined;
  }
  try {
    return UTF8_DECODER.decode(bytes);
  } catch {
    return undefined;
  }
}

function pathLeaksIn(root: string, file: string): readonly OwnershipLeak[] {
  const relative = normalizedRelativePath(root, file);
  return [...relative.matchAll(WORK_OWNER_PATTERN)].map((match) => ({
    file: relative,
    line: 0,
    source: 'path',
    token: match[0],
  }));
}

function textLeaksIn(root: string, file: string): readonly OwnershipLeak[] {
  const text = textOf(file);
  if (text === undefined) {
    return [];
  }
  return text.split('\n').flatMap((line, index) =>
    [...line.matchAll(WORK_OWNER_PATTERN)].map((match) => ({
      file: normalizedRelativePath(root, file),
      line: index + 1,
      source: 'text',
      token: match[0],
    })),
  );
}

function ownershipLeaksIn(root: string): readonly OwnershipLeak[] {
  return filesIn(root).flatMap((file) => [...pathLeaksIn(root, file), ...textLeaksIn(root, file)]);
}

/**
 * **过渡允许项（硬切 C4 引入，C6 / C8 删除）**：App 只许经 `@topos/plugin-work/wire` 这一个浏览器安全
 * 窄入口取工作项树的线上形状，消费者限于下表——团队活动面板 / 名册与其透传链（C6）、活动面板过渡期
 * 子代理 / 成员行（C5 / C6）、外部 Agent 任务列表刷新判据（C8）、live-state 的工作项树折叠，以及
 * 依赖配置。台账 Work 行因此未关闭。**表上每一项都必须仍然命中（不许留过期项）**，命中的行只许是窄入口；
 * 表外任何一处出现 Work 包名都算泄漏。
 */
const TRANSITIONAL_WIRE_TOKEN = '@topos/plugin-work/wire';
const TRANSITIONAL_FILES: ReadonlySet<string> = new Set([
  'gallery/activity-mark-migrated.tsx',
  'src/app/composition/conversation-monitor-model.ts',
  'src/app/composition/conversation-selection.ts',
  'src/app/composition/ConversationInspector.tsx',
  'src/app/composition/ConversationMonitor.tsx',
  'src/app/composition/ConversationWorkspace.tsx',
  'src/features/conversation/model/activity/active-dock-legacy.ts',
  'src/features/conversation/model/activity/active-dock.ts',
  'src/features/conversation/model/activity/conversation-work-tree.ts',
  'src/features/conversation/model/activity/team-activity-data.ts',
  'src/features/conversation/model/activity/work-tree.ts',
  'src/features/conversation/ui/activity/ActiveDock.tsx',
  'src/features/conversation/ui/activity/TeamActivityPanel.tsx',
  'src/features/external-agent/data/port.ts',
  'test/features/conversation/model/active-dock-activity.test.ts',
  'test/features/conversation/model/activity/conversation-work-tree.test.ts',
  'test/features/conversation/model/activity/team-activity-data.test.ts',
  'test/features/conversation/model/activity/team-dag-geometry.test.ts',
  'test/features/conversation/ui/active-dock-activity-panel.test.tsx',
  'test/features/conversation/ui/activity/background-in-both-panels.test.tsx',
  'test/features/conversation/ui/team-activity-panel.test.tsx',
  'test/integration/team-activity-wire.test.tsx',
  'test/integration/work-tree.test.ts',
  'tsconfig.json',
  'vitest.alias.ts',
]);
const TRANSITIONAL_DEPENDENCY_LINES: ReadonlyMap<string, string> = new Map([
  ['package.json', '"@topos/plugin-work": "workspace:*",'],
]);

function allowedTransitional(leak: OwnershipLeak, lineText: string): boolean {
  if (leak.source !== 'text') {
    return false;
  }
  const dependency = TRANSITIONAL_DEPENDENCY_LINES.get(leak.file);
  if (dependency !== undefined && lineText.trim() === dependency) {
    return true;
  }
  if (leak.file === 'test/package/dependency-audit.test.ts') {
    return (
      lineText.includes(TRANSITIONAL_WIRE_TOKEN) || lineText.trim() === "'@topos/plugin-work',"
    );
  }
  return TRANSITIONAL_FILES.has(leak.file) && lineText.includes(TRANSITIONAL_WIRE_TOKEN);
}

function lineOf(root: string, leak: OwnershipLeak): string {
  return readFileSync(path.join(root, leak.file), 'utf8').split('\n')[leak.line - 1] ?? '';
}

describe('Work owner 身份不侵入 App 包', () => {
  it('App 整棵包目录除过渡窄入口外不保存 Work 的包名或目录名', () => {
    const leaks = ownershipLeaksIn(APP_ROOT).filter(
      (leak) => !allowedTransitional(leak, lineOf(APP_ROOT, leak)),
    );

    expect(leaks).toEqual([]);
  });

  it('过渡允许表没有过期项：表上每个文件都仍经窄入口引用', () => {
    const hits = new Set(
      ownershipLeaksIn(APP_ROOT)
        .filter((leak) => lineOf(APP_ROOT, leak).includes(TRANSITIONAL_WIRE_TOKEN))
        .map((leak) => leak.file),
    );

    expect([...TRANSITIONAL_FILES].filter((file) => !hits.has(file))).toEqual([]);
  });

  it('过渡允许项只认表上文件里的窄入口：裸包名与表外文件仍算泄漏', () => {
    const leak = (file: string): OwnershipLeak => ({
      file,
      line: 1,
      source: 'text',
      token: '@topos/plugin-work',
    });
    const listed = leak('src/features/conversation/model/activity/work-tree.ts');

    expect(allowedTransitional(listed, "import { x } from '@topos/plugin-work';")).toBe(false);
    expect(allowedTransitional(listed, "import { x } from '@topos/plugin-work/wire';")).toBe(true);
    expect(
      allowedTransitional(leak('src/x.ts'), "import { x } from '@topos/plugin-work/wire';"),
    ).toBe(false);
  });

  it('目录路径中的 owner 名称也会被报告', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-path-'));
    try {
      const ownerDirectory = path.join(root, 'topos-plugin-work');
      mkdirSync(ownerDirectory);
      writeFileSync(path.join(ownerDirectory, 'neutral.ts'), 'export {};\n', 'utf8');

      expect(ownershipLeaksIn(root)).toEqual([
        {
          file: 'topos-plugin-work/neutral.ts',
          line: 0,
          source: 'path',
          token: 'topos-plugin-work',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('无扩展白名单的安全 UTF-8 文本仍会被扫描', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-text-'));
    try {
      writeFileSync(path.join(root, 'fixture.txt'), '@topos/plugin-work\n', 'utf8');

      expect(ownershipLeaksIn(root)).toEqual([
        {
          file: 'fixture.txt',
          line: 1,
          source: 'text',
          token: '@topos/plugin-work',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('合法 UTF-8 的 replacement character 不会掩盖 owner token', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-replacement-'));
    try {
      writeFileSync(path.join(root, 'fixture.txt'), '\uFFFD @topos/plugin-work\n', 'utf8');

      expect(ownershipLeaksIn(root)).toEqual([
        {
          file: 'fixture.txt',
          line: 1,
          source: 'text',
          token: '@topos/plugin-work',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('只忽略精确目录名', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-boundary-'));
    try {
      for (const directory of IGNORED_DIRECTORIES) {
        const ignored = path.join(root, directory);
        mkdirSync(ignored);
        writeFileSync(path.join(ignored, 'topos-plugin-work.txt'), '@topos/plugin-work\n', 'utf8');
      }
      const distribution = path.join(root, 'distribution');
      mkdirSync(distribution);
      writeFileSync(path.join(distribution, 'fixture.txt'), '@topos/plugin-work\n', 'utf8');

      expect(ownershipLeaksIn(root)).toEqual([
        {
          file: 'distribution/fixture.txt',
          line: 1,
          source: 'text',
          token: '@topos/plugin-work',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('跳过含 NUL 或真正非法 UTF-8 的正文', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-binary-'));
    try {
      writeFileSync(
        path.join(root, 'nul.bin'),
        Buffer.concat([Buffer.from('@topos/plugin-work', 'utf8'), Buffer.from([0])]),
      );
      writeFileSync(
        path.join(root, 'invalid.bin'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('@topos/plugin-work', 'utf8')]),
      );

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
