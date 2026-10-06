import {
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

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const APP_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-app');
const COMPOSER_QUEUE = path.join(APP_ROOT, 'src/features/conversation/ui/queue/ComposerQueue.tsx');
const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules']);
const PLATFORM_SOURCE_EXTENSIONS = /\.(?:css|ts|tsx)$/u;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
const RETIRED_COMPOSER_IDENTIFIERS = [
  '--desktop-pet-clearance',
  'DESKTOP_PET_CLEARANCE_VAR',
  'useDesktopPetClearance',
] as const;
const QUEUE_BOUNDARY_PATTERNS = [
  { id: 'composer-dock-lookup', pattern: /data-composer-dock/u },
  { id: 'layout-measurement', pattern: /getBoundingClientRect\s*\(/u },
  { id: 'computed-style-measurement', pattern: /getComputedStyle\s*\(/u },
  { id: 'resize-observation', pattern: /\bResizeObserver\b/u },
  { id: 'css-custom-property-write', pattern: /\.style\.(?:set|remove)Property\s*\(/u },
] as const;

interface ScannableEntry {
  readonly file: string;
  readonly symlink: boolean;
}

interface OwnershipLeak {
  readonly file: string;
  readonly source: 'path' | 'symlink' | 'text';
  readonly token: string;
}

function entriesIn(root: string): readonly ScannableEntry[] {
  return readdirSync(root, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return IGNORED_DIRECTORIES.has(entry.name) ? [] : entriesIn(target);
      }
      if (entry.isSymbolicLink()) {
        return [{ file: target, symlink: true }];
      }
      return entry.isFile() && PLATFORM_SOURCE_EXTENSIONS.test(entry.name)
        ? [{ file: target, symlink: false }]
        : [];
    });
}

function textOf(file: string, symlink: boolean): string {
  const symbolicLink = lstatSync(file).isSymbolicLink();
  if (symbolicLink !== symlink) {
    throw new Error(`${file} 的目录项类型在扫描期间发生变化。`);
  }
  const bytes = symbolicLink ? readlinkSync(file, { encoding: 'buffer' }) : readFileSync(file);
  if (bytes.includes(0)) {
    throw new Error(`${file} 是源码候选，却包含 NUL 字节。`);
  }
  return UTF8_DECODER.decode(bytes);
}

function retiredIdentifierLeaksIn(root: string): readonly OwnershipLeak[] {
  return entriesIn(root).flatMap(({ file, symlink }) => {
    const relative = path.relative(root, file).replaceAll('\\', '/');
    const pathLeaks = RETIRED_COMPOSER_IDENTIFIERS.filter((token) => relative.includes(token)).map(
      (token) => ({ file: relative, source: 'path' as const, token }),
    );
    const text = textOf(file, symlink);
    const source = symlink ? ('symlink' as const) : ('text' as const);
    const textLeaks = RETIRED_COMPOSER_IDENTIFIERS.filter((token) => text.includes(token)).map(
      (token) => ({ file: relative, source, token }),
    );
    return [...pathLeaks, ...textLeaks];
  });
}

function queueBoundaryViolations(source: string): readonly string[] {
  return QUEUE_BOUNDARY_PATTERNS.filter(({ pattern }) => pattern.test(source)).map(({ id }) => id);
}

describe('桌面宠物输入区扩展所有权', () => {
  it('App 不保留已经退役的桌面宠物专用队列避让标识', () => {
    expect(retiredIdentifierLeaksIn(APP_ROOT)).toEqual([]);
  });

  it('ComposerQueue 不测量布局、查找 composer dock 或向上发布 CSS 自定义属性', () => {
    expect(queueBoundaryViolations(readFileSync(COMPOSER_QUEUE, 'utf8'))).toEqual([]);
  });

  it('识别正文、路径与 symlink 目标中的退役标识，且不跟随 symlink', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-pet-composer-owner-'));
    try {
      const ownerDirectory = path.join(root, '--desktop-pet-clearance');
      mkdirSync(ownerDirectory);
      writeFileSync(path.join(ownerDirectory, 'fixture.tsx'), 'useDesktopPetClearance', 'utf8');
      const ignored = path.join(root, 'dist');
      mkdirSync(ignored);
      writeFileSync(path.join(ignored, 'owner.txt'), 'DESKTOP_PET_CLEARANCE_VAR', 'utf8');
      symlinkSync('dist/owner.txt', path.join(root, 'neutral-link'));
      symlinkSync('DESKTOP_PET_CLEARANCE_VAR', path.join(root, 'owner-link'));

      expect(retiredIdentifierLeaksIn(root)).toEqual([
        {
          file: '--desktop-pet-clearance/fixture.tsx',
          source: 'path',
          token: '--desktop-pet-clearance',
        },
        {
          file: '--desktop-pet-clearance/fixture.tsx',
          source: 'text',
          token: 'useDesktopPetClearance',
        },
        { file: 'owner-link', source: 'symlink', token: 'DESKTOP_PET_CLEARANCE_VAR' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('精确忽略生成目录，近似目录仍受扫描', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-pet-composer-ignore-'));
    try {
      for (const directory of IGNORED_DIRECTORIES) {
        const ignored = path.join(root, directory);
        mkdirSync(ignored);
        writeFileSync(path.join(ignored, 'fixture.ts'), 'useDesktopPetClearance', 'utf8');
        const similarlyNamed = path.join(root, `${directory}-fixture`);
        mkdirSync(similarlyNamed);
        writeFileSync(path.join(similarlyNamed, 'fixture.ts'), 'useDesktopPetClearance', 'utf8');
      }

      expect(retiredIdentifierLeaksIn(root)).toHaveLength(IGNORED_DIRECTORIES.size);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('源码候选含 NUL 或非法 UTF-8 时审计失败，非候选二进制不参与扫描', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-pet-composer-encoding-'));
    try {
      writeFileSync(
        path.join(root, 'binary.bin'),
        Buffer.concat([Buffer.from('useDesktopPetClearance'), Buffer.from([0])]),
      );
      expect(retiredIdentifierLeaksIn(root)).toEqual([]);

      writeFileSync(
        path.join(root, 'nul.tsx'),
        Buffer.concat([Buffer.from('useDesktopPetClearance'), Buffer.from([0])]),
      );
      expect(() => retiredIdentifierLeaksIn(root)).toThrow(/NUL/u);
      rmSync(path.join(root, 'nul.tsx'));

      writeFileSync(
        path.join(root, 'invalid.css'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('useDesktopPetClearance')]),
      );
      expect(() => retiredIdentifierLeaksIn(root)).toThrow();
      rmSync(path.join(root, 'invalid.css'));

      symlinkSync(Buffer.from([0xff]), path.join(root, 'invalid-link'));
      expect(() => retiredIdentifierLeaksIn(root)).toThrow();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('结构判据能拦住改名后的同类专用通道，而不误报普通队列逻辑', () => {
    const renamedCoupling = `
      const dock = node.closest('[data-composer-dock]');
      const offset = node.getBoundingClientRect().height;
      new ResizeObserver(() => dock.style.setProperty('--pet-queue-offset', String(offset)));
    `;

    expect(queueBoundaryViolations(renamedCoupling)).toEqual([
      'composer-dock-lookup',
      'layout-measurement',
      'resize-observation',
      'css-custom-property-write',
    ]);
    expect(queueBoundaryViolations('const ids = items.map((item) => item.id);')).toEqual([]);
  });
});
