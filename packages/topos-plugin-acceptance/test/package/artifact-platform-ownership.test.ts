import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const workspaceRoot = path.resolve(process.cwd(), '../..');
const coreSourceRoot = path.join(workspaceRoot, 'packages', 'topos-core', 'src');
const artifactPrivateIdentifiers = [
  'DEFAULT_OUTPUT_DIRNAME',
  'DEFAULT_DRAFTS_DIRNAME',
  'ARTIFACT_OUTPUT_DIRNAME',
  'ARTIFACT_DRAFTS_DIRNAME',
  '<ws>/out',
  '<ws>/drafts',
] as const;
const artifactPrivateDirectoryNames = new Set(['out', 'drafts']);

function sourceFilesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return sourceFilesIn(target);
    }
    return entry.isFile() && entry.name.endsWith('.ts') ? [target] : [];
  });
}

function parsedSource(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

function artifactOwnerImportsIn(source: ts.SourceFile): readonly string[] {
  const imports: string[] = [];
  const visit = (node: ts.Node): void => {
    const moduleSpecifier =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
        ? node.moduleSpecifier.text
        : undefined;
    if (
      moduleSpecifier === '@topos/plugin-artifact' ||
      moduleSpecifier?.startsWith('@topos/plugin-artifact/') === true
    ) {
      imports.push(moduleSpecifier);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
}

function privateDirectoryLiteralsIn(source: ts.SourceFile): readonly string[] {
  const literals: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) && artifactPrivateDirectoryNames.has(node.text)) {
      literals.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return literals;
}

function libraryPathDeclarationsIn(source: ts.SourceFile): readonly string[] {
  const declarations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertySignature(node) &&
      ts.isInterfaceDeclaration(node.parent) &&
      node.parent.name.text === 'WorkspacePaths' &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'library'
    ) {
      declarations.push('WorkspacePaths.library');
    }
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'library' &&
      node.initializer.getText(source).includes("path.join(dir, 'library')")
    ) {
      declarations.push('workspace layout library');
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return declarations;
}

describe('Artifact owner 私有目录知识不侵入 Core', () => {
  it('Core 生产源码不引用 owner 包、目录常量或缺省目录', () => {
    const leaks = sourceFilesIn(coreSourceRoot).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const source = parsedSource(file, text);
      const relativeFile = path.relative(workspaceRoot, file);
      const identifierLeaks = artifactPrivateIdentifiers
        .filter((identifier) => text.includes(identifier))
        .map((identifier) => ({ file: relativeFile, identifier }));
      const importLeaks = artifactOwnerImportsIn(source).map((identifier) => ({
        file: relativeFile,
        identifier: `${identifier} import`,
      }));
      const directoryLeaks = privateDirectoryLiteralsIn(source).map((identifier) => ({
        file: relativeFile,
        identifier: `${identifier} directory literal`,
      }));
      const pathLeaks = libraryPathDeclarationsIn(source).map((identifier) => ({
        file: relativeFile,
        identifier,
      }));
      return [...identifierLeaks, ...importLeaks, ...directoryLeaks, ...pathLeaks];
    });

    expect(leaks).toEqual([]);
  });
});

/**
 * 硬切 C3a 的平台门禁：五个平台包按**领域字节**扫，而不只是包名。
 *
 * Core / Host / CLI / Desktop 一处都不许有；App 的产物卡片、资料库页与外壳接线归 C3b /
 * C3c，残留只许出现在下面这张逐文件清单里，而且是**棘轮**：清单里的文件不再命中就必须
 * 从清单删掉，清单外的文件一命中就红。C3b / C3c 各自删到零后，这张清单随之清空。
 */
const PLATFORM_PACKAGES = ['topos-core', 'topos-host', 'topos-app', 'topos-cli', 'topos-desktop'];
const PLATFORM_SCAN_ROOTS = ['src', 'gallery', 'src-tauri/src'];
const PLATFORM_SCAN_FILES = [
  'package.json',
  'tsconfig.json',
  'vitest.config.ts',
  'vitest.browser.config.ts',
];
const ARTIFACT_DOMAIN_BYTES = new RegExp(
  [
    String.raw`artifact\.(?:published|superseded)`,
    String.raw`\bArtifact(?:View|PreviewView|PublishedEvent|SupersededEvent|Preview)\b`,
    String.raw`\bartifact_(?:draft|publish|search|read)\b`,
    String.raw`['"\x60]library\.[a-z-]+['"\x60]`,
    String.raw`\bLibraryRow\b`,
    String.raw`artifact-listings`,
    String.raw`features/library`,
    String.raw`artifact-(?:not-found|cleaned)`,
    String.raw`@topos/plugin-artifact`,
    String.raw`topos-plugin-artifact`,
    String.raw`\bartifactLibraryFor\b`,
    String.raw`\bannouncedArtifacts\b`,
    String.raw`\bFrozenArtifact\b`,
  ].join('|'),
  'u',
);
/** C3b：转录里的产物行与图片棚（换成通用 `files` 正文块后删除）。 */
const APP_RESIDUAL_C3B = [
  'src/features/conversation/model/transcript/transcript-artifacts.ts',
  'src/features/conversation/model/transcript/transcript-images.ts',
  'src/features/conversation/model/transcript/transcript-types.ts',
  'src/features/conversation/ui/transcript/AppTranscript.tsx',
  'src/features/conversation/ui/transcript/ArtifactShelf.tsx',
  'src/features/conversation/ui/transcript/ImageArtifactGrid.tsx',
  'src/features/conversation/ui/transcript/ImageArtifactTile.tsx',
  'src/features/conversation/ui/transcript/inline-file-state.ts',
  'src/features/conversation/ui/transcript/InlineFilePreview.tsx',
  'src/features/conversation/ui/transcript/thumbnail-source.tsx',
  'src/shared/lib/artifact-frames.ts',
];
/** C3c：资料库页、外壳接线与验收台（迁入 owner surface、改读通用文件来源后删除）。 */
const APP_RESIDUAL_C3C = [
  'gallery/app-preview.tsx',
  'gallery/fixtures.ts',
  'gallery/pane.tsx',
  'gallery/preview-plugin-dispatch.ts',
  'src/app/app-props.ts',
  'src/app/composition/app-flows.ts',
  'src/app/composition/compose-library-task.ts',
  'src/app/composition/conversation-monitor-model.ts',
  'src/app/composition/ConversationInspector.tsx',
  'src/app/composition/ConversationMonitor.tsx',
  'src/app/composition/ConversationWorkspace.tsx',
  'src/app/composition/host-actions.ts',
  'src/app/composition/idle-preload.ts',
  'src/app/composition/lazy-routes.tsx',
  'src/app/composition/live-fallbacks.ts',
  'src/app/composition/live-state.ts',
  'src/app/composition/use-root-derivations.ts',
  'src/app/composition/use-session-library.ts',
  'src/app/composition/use-workspace-navigation.ts',
  'src/app/composition/workspace-commands.ts',
  'src/app/composition/WorkspaceOverlays.tsx',
  'src/app/composition/WorkspacePalette.tsx',
  'src/app/composition/WorkspaceRoutes.tsx',
  'src/features/command-palette/model/palette-results.ts',
  'src/features/conversation/model/composer/composer-files.ts',
  'src/features/conversation/model/session-artifacts.ts',
  'src/features/conversation/model/session-files.ts',
  'src/features/conversation/ui/composer/ComposerDock.tsx',
  'src/features/library/data/index.ts',
  'src/features/library/data/library-commands.ts',
  'src/features/library/data/library-explain.ts',
  'src/features/library/data/library-parse.ts',
  'src/features/library/index.ts',
  'src/features/library/model/index.ts',
  'src/features/library/model/library-dedupe.ts',
  'src/features/library/model/library-hierarchy.ts',
  'src/features/library/model/library-index.ts',
  'src/features/library/model/library-live.ts',
  'src/features/library/model/library-preview-text.ts',
  'src/features/library/model/library-preview.ts',
  'src/features/library/model/library-tree.ts',
  'src/features/library/model/text-diff.ts',
  'src/features/library/ui/AppLibrary.tsx',
  'src/features/library/ui/DiffView.tsx',
  'src/features/library/ui/library-columns.tsx',
  'src/features/library/ui/LibraryOverlays.tsx',
  'src/features/library/ui/MonacoCodePreview.tsx',
  'src/features/library/ui/use-library-selection.tsx',
  'src/features/workspaces/ui/WorkspaceFileBrowser.tsx',
  'src/platform/host/contracts/artifact-listings.ts',
];
const APP_RESIDUAL = new Set([...APP_RESIDUAL_C3B, ...APP_RESIDUAL_C3C]);
const SKIPPED = new Set(['node_modules', 'dist', 'target', 'plugin-catalog', 'gen', 'coverage']);

function platformFilesOf(packageDir: string): readonly string[] {
  const root = path.join(workspaceRoot, 'packages', packageDir);
  const walk = (dir: string): readonly string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return SKIPPED.has(entry.name) ? [] : walk(target);
      }
      return entry.isFile() ? [target] : [];
    });
  return [
    ...PLATFORM_SCAN_ROOTS.map((relative) => path.join(root, relative))
      .filter((dir) => existsSync(dir))
      .flatMap(walk),
    ...PLATFORM_SCAN_FILES.map((relative) => path.join(root, relative)).filter((file) =>
      existsSync(file),
    ),
  ];
}

/** 命中领域字节的文件，路径相对包根。 */
function artifactDomainHitsOf(
  packageDir: string,
  read: (file: string) => string = (file) => readFileSync(file, 'utf8'),
): readonly string[] {
  const root = path.join(workspaceRoot, 'packages', packageDir);
  return platformFilesOf(packageDir)
    .filter((file) => ARTIFACT_DOMAIN_BYTES.test(read(file)))
    .map((file) => path.relative(root, file).split(path.sep).join('/'))
    .sort();
}

describe('Artifact 领域字节不侵入五个平台包（硬切 C3a）', () => {
  it('Core、Host、CLI、Desktop 整树零命中', () => {
    const hits = PLATFORM_PACKAGES.filter((name) => name !== 'topos-app').flatMap((name) =>
      artifactDomainHitsOf(name).map((file) => `${name}/${file}`),
    );

    expect(hits).toEqual([]);
  });

  it('App 只在 C3b / C3c 的残留清单里命中，且清单是棘轮', () => {
    const hits = artifactDomainHitsOf('topos-app');
    const unexpected = hits.filter((file) => !APP_RESIDUAL.has(file));
    const stale = [...APP_RESIDUAL].filter((file) => !hits.includes(file));

    expect({ unexpected, stale }).toEqual({ unexpected: [], stale: [] });
  });

  it('扫描器认得出每一类领域字节，不靠包名一项撑场', () => {
    const samples = [
      "type: 'artifact.published'",
      'ArtifactView',
      'artifact_publish',
      "method: 'library.search'",
      'LibraryRow',
      "from '@topos/plugin-artifact'",
      "'artifact-cleaned'",
      'artifactLibraryFor(workspace)',
    ];

    expect(samples.filter((sample) => !ARTIFACT_DOMAIN_BYTES.test(sample))).toEqual([]);
    expect(ARTIFACT_DOMAIN_BYTES.test("type: 'resource-removed'")).toBe(false);
  });
});
