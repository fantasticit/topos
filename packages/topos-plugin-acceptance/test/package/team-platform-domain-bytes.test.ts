/**
 * Team 的领域字节不在平台包里（硬切 C6-8 / design §23.5 关闭判据第一件）。
 *
 * 按**领域字节**扫，不按包名：包名与测试别名、成员帧与唤醒事件类型、黑板、成员引用、命名空间、
 * 派生会话记号、环境门闩、成员执行者字面量、团队名词与 `team*` / `Team*` 标识。任何一个出现在
 * 平台包的源码、用例、gallery 或构建配置里，都说明平台仍在替 Team 说话。
 *
 * **资产格式白名单**（design §23.4 / §18）：专家包清单的 `expertType: team` 是第三方资产格式，
 * core 的解析 / 名册 / 物化与它们自己的用例必然出现这个词，平台只经 `expertPackageShapeOf`
 * 把它映射为「一组」。Apple 签名用的 Team ID 与 Team 插件无关。
 *
 * **待迁出名单只许缩**：每一项都必须仍然命中，迁走即删；名单清空即关闭判据第一件成立。
 */
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');

/** 平台五包里要扫的目录与文件，相对仓库根。 */
const PLATFORM_ROOTS = [
  'packages/topos-core/src',
  'packages/topos-core/test',
  'packages/topos-core/README.md',
  'packages/topos-host/src',
  'packages/topos-host/test',
  'packages/topos-host/package.json',
  'packages/topos-host/tsconfig.json',
  'packages/topos-host/vitest.config.ts',
  'packages/topos-app/src',
  'packages/topos-app/test',
  'packages/topos-app/gallery',
  'packages/topos-app/package.json',
  'packages/topos-app/vitest.alias.ts',
  'packages/topos-app/vite.config.ts',
  'packages/topos-cli/src',
  'packages/topos-cli/test',
  'packages/topos-cli/package.json',
  'packages/topos-cli/vitest.config.ts',
  'packages/topos-desktop/src',
  'packages/topos-desktop/src-tauri/src',
  'packages/topos-desktop/test',
  'packages/topos-desktop/scripts',
] as const;

const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules', 'target']);

/** Team 的领域字节。`plugin-team` 带右边界；`team*` 标识只认驼峰续写。 */
export const TEAM_DOMAIN_PATTERN = new RegExp(
  [
    'plugin-team(?![a-z0-9-])',
    '@test-plugin/team',
    String.raw`\b[Tt]eams?\b`,
    String.raw`\bTEAMS?\b`,
    String.raw`\bTeam[A-Z]\w*`,
    String.raw`\bteam[A-Z]\w*`,
    String.raw`member\.(?:started|status|report|progress|wakeup)`,
    'member-wakeup',
    '[Bb]lackboard',
    'memberOfRef',
    'memberRef',
    String.raw`topos\.team`,
    '--member-',
    'TOPOS_TEAM',
    "'member'",
  ].join('|'),
  'u',
);

/** 资产格式与无关同名词的精确白名单（文件级）。 */
export const ASSET_FORMAT_ALLOWLIST: readonly string[] = [
  'packages/topos-core/src/expert/package.ts',
  'packages/topos-core/test/expert/package.test.ts',
  'packages/topos-core/test/expert/roster.test.ts',
  'packages/topos-core/test/expert/package-avatar.test.ts',
  'packages/topos-core/test/node/expert-package.test.ts',
  'packages/topos-core/test/composition/expert-package-definitions.test.ts',
  'packages/topos-core/test/protocol/summon.test.ts',
];

/**
 * 等待迁出的平台文件（App 的团队活动面板、成员转录卡、启动台 / 输入区 / 斜杠的团队分区与
 * 它们的用例与预览，硬切 C6-5 … C6-7）。**只许缩**。
 */
export const PENDING_TEAM_SURFACE: readonly string[] = [
  'packages/topos-app/gallery/activity-mark-migrated.tsx',
  'packages/topos-app/gallery/app-preview.tsx',
  'packages/topos-app/gallery/collaboration-preview.tsx',
  'packages/topos-app/gallery/fixtures.ts',
  'packages/topos-app/gallery/sections-panels.tsx',
  'packages/topos-app/gallery/team-board-preview.html',
  'packages/topos-app/gallery/team-board-preview.tsx',
  'packages/topos-app/package.json',
  'packages/topos-app/src/app/bootstrap/first-paint.ts',
  'packages/topos-app/src/app/composition/AppWorkspace.tsx',
  'packages/topos-app/src/app/composition/ConversationInspector.tsx',
  'packages/topos-app/src/app/composition/ConversationMonitor.tsx',
  'packages/topos-app/src/app/composition/ConversationWorkspace.tsx',
  'packages/topos-app/src/app/composition/app-flows.ts',
  'packages/topos-app/src/app/composition/conversation-monitor-model.ts',
  'packages/topos-app/src/app/composition/conversation-monitor.module.css',
  'packages/topos-app/src/app/composition/host-commands.ts',
  'packages/topos-app/src/app/composition/live-state.ts',
  'packages/topos-app/src/features/conversation/application/activity/use-team-board.ts',
  'packages/topos-app/src/features/conversation/application/index.ts',
  'packages/topos-app/src/features/conversation/application/queue/use-session-queue.ts',
  'packages/topos-app/src/features/conversation/data/activity/board-commands.ts',
  'packages/topos-app/src/features/conversation/data/activity/board-parse.ts',
  'packages/topos-app/src/features/conversation/model/activity/active-dock-legacy.ts',
  'packages/topos-app/src/features/conversation/model/activity/team-activity-data.ts',
  'packages/topos-app/src/features/conversation/model/activity/team-board-data.ts',
  'packages/topos-app/src/features/conversation/model/activity/team-dag-geometry.ts',
  'packages/topos-app/src/features/conversation/model/activity/team-experts.ts',
  'packages/topos-app/src/features/conversation/model/conversation-service.ts',
  'packages/topos-app/src/features/conversation/model/index.ts',
  'packages/topos-app/src/features/conversation/model/transcript/member-turns.ts',
  'packages/topos-app/src/features/conversation/model/transcript/tool-input.ts',
  'packages/topos-app/src/features/conversation/model/transcript/transcript-groups.ts',
  'packages/topos-app/src/features/conversation/model/transcript/transcript-member.ts',
  'packages/topos-app/src/features/conversation/model/transcript/transcript-model.ts',
  'packages/topos-app/src/features/conversation/model/transcript/transcript-types.ts',
  'packages/topos-app/src/features/conversation/ui/activity/ActiveDock.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/BackgroundProcessList.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/TeamActivityPanel.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/TeamBoard.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/TeamDag.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/TeamLeaderCard.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/TeamMemberCard.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/TeamRoster.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/TeamTaskChip.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/TeamTaskDetail.tsx',
  'packages/topos-app/src/features/conversation/ui/activity/active-dock.module.css',
  'packages/topos-app/src/features/conversation/ui/activity/background-processes.module.css',
  'packages/topos-app/src/features/conversation/ui/activity/dock-shell.ts',
  'packages/topos-app/src/features/conversation/ui/activity/team-activity.module.css',
  'packages/topos-app/src/features/conversation/ui/activity/team-board.module.css',
  'packages/topos-app/src/features/conversation/ui/composer/AppComposer.tsx',
  'packages/topos-app/src/features/conversation/ui/composer/ComposerDock.tsx',
  'packages/topos-app/src/features/conversation/ui/composer/ComposerFooter.tsx',
  'packages/topos-app/src/features/conversation/ui/composer/ComposerPlus.tsx',
  'packages/topos-app/src/features/conversation/ui/composer/SlashPicker.tsx',
  'packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx',
  'packages/topos-app/src/features/conversation/ui/transcript/ProcessCard.tsx',
  'packages/topos-app/src/features/conversation/ui/transcript/app-transcript.module.css',
  'packages/topos-app/src/features/launchpad/application/index.ts',
  'packages/topos-app/src/features/launchpad/application/use-summon.ts',
  'packages/topos-app/src/features/launchpad/application/use-team-picker.ts',
  'packages/topos-app/src/features/launchpad/data/catalog-commands.ts',
  'packages/topos-app/src/features/launchpad/data/summon-commands.ts',
  'packages/topos-app/src/features/launchpad/index.ts',
  'packages/topos-app/src/features/launchpad/model/catalog-types.ts',
  'packages/topos-app/src/features/launchpad/model/launchpad-service.ts',
  'packages/topos-app/src/features/launchpad/model/slash-picker.ts',
  'packages/topos-app/src/features/launchpad/ui/AgentCatalogSlot.tsx',
  'packages/topos-app/src/features/launchpad/ui/SummonCatalog.tsx',
  'packages/topos-app/src/features/launchpad/ui/SummonChip.tsx',
  'packages/topos-app/src/features/launchpad/ui/SummonDetail.tsx',
  'packages/topos-app/src/features/launchpad/ui/TeamCatalogSlot.tsx',
  'packages/topos-app/src/features/workspaces/index.ts',
  'packages/topos-app/src/features/workspaces/ui/FilePicker.tsx',
  'packages/topos-app/src/shared/lib/local-agent-label.ts',
  'packages/topos-app/src/shared/lib/presentation.ts',
  'packages/topos-app/src/shared/ui/panes.module.css',
  'packages/topos-app/test/agent-builder-modal.fixture.tsx',
  'packages/topos-app/test/app/composition/conversation-monitor-model.test.ts',
  'packages/topos-app/test/app/composition/conversation-monitor.test.tsx',
  'packages/topos-app/test/app/composition/inspector-sections.test.tsx',
  'packages/topos-app/test/fake-host.ts',
  'packages/topos-app/test/features/capabilities/ui/capability-pane.test.tsx',
  'packages/topos-app/test/features/conversation/application/activity/dock-height.test.tsx',
  'packages/topos-app/test/features/conversation/data/activity/board-commands.test.ts',
  'packages/topos-app/test/features/conversation/model/active-dock-activity.test.ts',
  'packages/topos-app/test/features/conversation/model/active-dock-dedupe.test.ts',
  'packages/topos-app/test/features/conversation/model/active-dock-kind-labels.test.ts',
  'packages/topos-app/test/features/conversation/model/activity/active-dock.test.ts',
  'packages/topos-app/test/features/conversation/model/activity/conversation-work-tree.test.ts',
  'packages/topos-app/test/features/conversation/model/activity/team-activity-data.test.ts',
  'packages/topos-app/test/features/conversation/model/activity/team-board-data.test.ts',
  'packages/topos-app/test/features/conversation/model/activity/team-dag-geometry.test.ts',
  'packages/topos-app/test/features/conversation/model/transcript/member-turns.test.ts',
  'packages/topos-app/test/features/conversation/model/transcript/transcript-groups.test.ts',
  'packages/topos-app/test/features/conversation/model/transcript/transcript-member.test.ts',
  'packages/topos-app/test/features/conversation/ui/active-dock-activity-panel.test.tsx',
  'packages/topos-app/test/features/conversation/ui/active-dock-card-grammar.test.tsx',
  'packages/topos-app/test/features/conversation/ui/active-dock-identity-parity.test.tsx',
  'packages/topos-app/test/features/conversation/ui/active-dock-panel.test.tsx',
  'packages/topos-app/test/features/conversation/ui/activity/background-in-both-panels.test.tsx',
  'packages/topos-app/test/features/conversation/ui/derivation-memo.test.tsx',
  'packages/topos-app/test/features/conversation/ui/member-card-collapse.test.tsx',
  'packages/topos-app/test/features/conversation/ui/member-failure-reason.test.tsx',
  'packages/topos-app/test/features/conversation/ui/member-flow-beam.test.tsx',
  'packages/topos-app/test/features/conversation/ui/member-name-visible.test.tsx',
  'packages/topos-app/test/features/conversation/ui/mention-chip-leak.test.tsx',
  'packages/topos-app/test/features/conversation/ui/slash-picker-icons.test.tsx',
  'packages/topos-app/test/features/conversation/ui/summon-composer.test.tsx',
  'packages/topos-app/test/features/conversation/ui/team-activity-panel.test.tsx',
  'packages/topos-app/test/features/conversation/ui/team-card-density.test.ts',
  'packages/topos-app/test/features/conversation/ui/team-member-merge.test.tsx',
  'packages/topos-app/test/features/conversation/ui/team-turn-identity.test.tsx',
  'packages/topos-app/test/features/conversation/ui/transcript-anchors.test.tsx',
  'packages/topos-app/test/features/conversation/ui/transcript/member-card.test.tsx',
  'packages/topos-app/test/features/conversation/ui/transcript/team-board-card.test.tsx',
  'packages/topos-app/test/features/conversation/ui/transcript/team-board-members.test.tsx',
  'packages/topos-app/test/features/conversation/ui/transcript/turn-state-style.test.ts',
  'packages/topos-app/test/features/launchpad/application/use-summon.test.tsx',
  'packages/topos-app/test/features/launchpad/model/summon-catalog.test.ts',
  'packages/topos-app/test/features/launchpad/ui/summon-letter-face.test.tsx',
  'packages/topos-app/test/features/launchpad/ui/team-catalog-slot.test.tsx',
  'packages/topos-app/test/fixtures/member-wire.ts',
  'packages/topos-app/test/integration/active-dock-wire.test.tsx',
  'packages/topos-app/test/integration/agent-builder-modal.browser.test.ts',
  'packages/topos-app/test/integration/assistant-session-title.test.ts',
  'packages/topos-app/test/integration/board-cursor-shape.test.ts',
  'packages/topos-app/test/integration/chrome-button.test.tsx',
  'packages/topos-app/test/integration/composer-mention.test.tsx',
  'packages/topos-app/test/integration/composer-team-agent-mention.test.tsx',
  'packages/topos-app/test/integration/composer-team-removed.test.tsx',
  'packages/topos-app/test/integration/composer-team.test.tsx',
  'packages/topos-app/test/integration/native-chrome-selectable-wire.test.ts',
  'packages/topos-app/test/integration/slash-picker.test.ts',
  'packages/topos-app/test/integration/summon-catalog-pane.test.tsx',
  'packages/topos-app/test/integration/summon-single-truth.test.tsx',
  'packages/topos-app/test/integration/team-activity-wire.test.tsx',
  'packages/topos-app/test/integration/team-board-height.test.ts',
  'packages/topos-app/test/integration/team-board-markdown.test.tsx',
  'packages/topos-app/test/integration/team-board.test.tsx',
  'packages/topos-app/test/integration/team-picker-workspace.test.tsx',
  'packages/topos-app/test/integration/turn-isolation.test.tsx',
  'packages/topos-app/test/integration/wire-host-actions.test.tsx',
  'packages/topos-app/test/integration/work-tree.test.ts',
  'packages/topos-app/test/package/core-from-src.test.ts',
  'packages/topos-app/test/package/dependency-audit.test.ts',
  'packages/topos-app/test/package/dev-watch-ignores.test.ts',
  'packages/topos-app/test/package/host-graph-weight.test.ts',
  'packages/topos-app/test/package/plugin-ownership.test.ts',
  'packages/topos-app/test/package/user-facing-agent-copy.test.ts',
  'packages/topos-app/test/platform/host/summon-flush-spin.test.tsx',
  'packages/topos-app/test/platform/host/summon-refresh-guard.test.tsx',
  'packages/topos-app/test/plugin-card-preview.tsx',
  'packages/topos-app/test/shared/lib/agent-identity.test.ts',
  'packages/topos-app/test/shared/lib/work-assignee.test.ts',
  'packages/topos-app/test/shared/theme/overlay-elevation.test.ts',
  'packages/topos-app/test/shared/ui/agent-avatar.test.tsx',
  'packages/topos-app/vite.config.ts',
  'packages/topos-app/vitest.alias.ts',
];

interface DomainHit {
  readonly file: string;
  readonly line: number;
  readonly token: string;
}

function filesUnder(root: string): readonly string[] {
  let stat;
  try {
    stat = lstatSync(root);
  } catch {
    return [];
  }
  if (stat.isFile()) {
    return [root];
  }
  return readdirSync(root, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return IGNORED_DIRECTORIES.has(entry.name) ? [] : filesUnder(target);
      }
      return entry.isFile() ? [target] : [];
    });
}

/** 一棵目录里的命中：路径本身与文本逐行。二进制文件（含 NUL）只看路径。 */
export function domainHitsIn(base: string, roots: readonly string[]): readonly DomainHit[] {
  return roots.flatMap((root) =>
    filesUnder(path.join(base, root)).flatMap((absolute) => {
      const file = path.relative(base, absolute).replaceAll('\\', '/');
      const pathHit = TEAM_DOMAIN_PATTERN.exec(file);
      const hits: DomainHit[] = pathHit === null ? [] : [{ file, line: 0, token: pathHit[0] }];
      const bytes = readFileSync(absolute);
      if (bytes.includes(0)) {
        return hits;
      }
      bytes
        .toString('utf8')
        .split('\n')
        .forEach((text, index) => {
          const match = TEAM_DOMAIN_PATTERN.exec(text);
          if (match !== null) {
            hits.push({ file, line: index + 1, token: match[0] });
          }
        });
      return hits;
    }),
  );
}

function listed(entries: readonly string[], file: string): boolean {
  return entries.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));
}

describe('平台包不含 Team 的领域字节', () => {
  const hits = domainHitsIn(WORKSPACE_ROOT, PLATFORM_ROOTS);

  it('白名单与待迁出名单之外零命中', () => {
    expect(
      hits.filter(
        (hit) =>
          !listed(ASSET_FORMAT_ALLOWLIST, hit.file) && !listed(PENDING_TEAM_SURFACE, hit.file),
      ),
    ).toEqual([]);
  });

  it('两张名单里的每一项都仍然命中（迁走了就必须从名单里删掉）', () => {
    const stale = [...ASSET_FORMAT_ALLOWLIST, ...PENDING_TEAM_SURFACE].filter(
      (entry) => !hits.some((hit) => listed([entry], hit.file)),
    );

    expect(stale).toEqual([]);
  });

  it('扫描确实覆盖到了平台源码（目录塌成空会让上面两条变成空头支票）', () => {
    const scanned = PLATFORM_ROOTS.flatMap((root) => filesUnder(path.join(WORKSPACE_ROOT, root)));

    expect(scanned.length).toBeGreaterThan(1000);
  });
});

describe('领域字节扫描器自身', () => {
  it('认得出文本与路径里的领域字节，近似包名与无关单词不误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-team-domain-'));
    try {
      mkdirSync(path.join(root, 'pkg', 'team-board'), { recursive: true });
      writeFileSync(path.join(root, 'pkg', 'team-board', 'a.ts'), 'export {};\n');
      writeFileSync(
        path.join(root, 'pkg', 'b.ts'),
        [
          "import x from '@topos/plugin-team/browser';",
          "const steam = 'steamboat';",
          'const runtime = teamRuntimeOf(input);',
          "import y from '@fixture/plugin-teamwork';",
          "const assignee = 'member';",
          "const doc = 'TOPOS_TEAM';",
        ].join('\n'),
      );

      expect(
        domainHitsIn(root, ['pkg']).map(({ file, line, token }) => [file, line, token]),
      ).toEqual([
        ['pkg/b.ts', 1, 'plugin-team'],
        ['pkg/b.ts', 3, 'teamRuntimeOf'],
        ['pkg/b.ts', 5, "'member'"],
        ['pkg/b.ts', 6, 'TOPOS_TEAM'],
        ['pkg/team-board/a.ts', 0, 'team'],
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
