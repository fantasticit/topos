/**
 * `@file{…}` 引用先形成**独立交付副本**（`file-references.ts`）：外部 CLI 不依赖当前 cwd 解读相对
 * 路径，因此正文里的引用换成一份落在插件数据根下、按内容命名的副本的绝对路径。
 *
 * - 上传目录里的文件直接读字节；资料库里的文件经插件间调用取；资料库缺席即明确「不可用」；
 * - 副本名只取原名的扩展名（按显示名优先），同样的字节得到同样的名字；
 * - 一次最多 16 份；没有引用时正文一字不动。
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExternalFileLibraryUnavailableError, type ExternalFileLibrary } from '@/file-library.js';
import { externalFileReferences } from '@/node/session-input/file-references.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function setup() {
  const fixture = await ownerSessionFixture('file-references');
  cleanup = fixture.close;
  await mkdir(path.join(fixture.root, 'uploads'), { recursive: true });
  await writeFile(path.join(fixture.root, 'uploads', 'brief.md'), '# 需求');
  return fixture;
}

function libraryOf(fetchReference: ExternalFileLibrary['fetchReference']): ExternalFileLibrary {
  return { fetchReference } as unknown as ExternalFileLibrary;
}

/** 正文里每一处替换出来的 `{ name, path }`。 */
function referencesIn(text: string): { name: string; path: string }[] {
  return [...text.matchAll(/文件引用 (\{[^}]*\})/gu)].map(
    (matched) => JSON.parse(matched[1] ?? '{}') as { name: string; path: string },
  );
}

describe('externalFileReferences', () => {
  it('没有引用时正文一字不动', async () => {
    const fixture = await setup();

    await expect(
      externalFileReferences(fixture.owner, '读一下 README', 'local', undefined),
    ).resolves.toBe('读一下 README');
  });

  it('上传目录里的文件换成按内容命名、保留扩展名的独立副本，其余正文原样', async () => {
    const fixture = await setup();

    const text = await externalFileReferences(
      fixture.owner,
      '先读 @file{uploads/brief.md|需求说明.md} 再动手',
      'local',
      undefined,
    );

    expect(text.startsWith('先读 文件引用 ')).toBe(true);
    expect(text.endsWith(' 再动手')).toBe(true);
    const [reference] = referencesIn(text);
    expect(reference?.name).toBe('需求说明.md');
    expect(path.isAbsolute(reference?.path ?? '')).toBe(true);
    expect(reference?.path.startsWith(fixture.owner.workspace.process.home)).toBe(true);
    expect(path.extname(reference?.path ?? '')).toBe('.md');
    await expect(readFile(reference?.path ?? '', 'utf8')).resolves.toBe('# 需求');
  });

  it('资料库里的文件经插件间调用取字节；同样的字节得到同样的副本名', async () => {
    const fixture = await setup();
    const fetchReference = vi.fn(async () => ({
      name: 'report.pdf',
      content: new TextEncoder().encode('同一份'),
    }));

    const text = await externalFileReferences(
      fixture.owner,
      '@file{lib-1|report.pdf} 与 @file{lib-2}',
      'local',
      libraryOf(fetchReference),
    );

    expect(fetchReference).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'workspace', id: 'lib-1' }),
    );
    const [first, second] = referencesIn(text);
    expect(first?.name).toBe('report.pdf');
    expect(second?.name).toBe('lib-2');
    expect(path.basename(first?.path ?? '', '.pdf')).toBe(path.basename(second?.path ?? ''));
  });

  it('资料库缺席或报不可用时明确说「不可用」；别的错误原样抛出', async () => {
    const fixture = await setup();
    const unavailable = libraryOf(async () => {
      throw new ExternalFileLibraryUnavailableError();
    });
    const failure = new Error('fixture-disk');
    const broken = libraryOf(async () => {
      throw failure;
    });

    const absentMessage = await externalFileReferences(
      fixture.owner,
      '@file{lib-1}',
      'local',
      undefined,
    ).catch((error: Error) => error.message);
    const unavailableMessage = await externalFileReferences(
      fixture.owner,
      '@file{lib-1}',
      'local',
      unavailable,
    ).catch((error: Error) => error.message);

    expect(unavailableMessage).toBe(absentMessage);
    await expect(
      externalFileReferences(fixture.owner, '@file{lib-1}', 'local', broken),
    ).rejects.toBe(failure);
  });

  it('一次超过 16 份引用时拒绝，一份副本都不写', async () => {
    const fixture = await setup();
    const fetchReference = vi.fn();
    const text = Array.from({ length: 17 }, (_, index) => `@file{lib-${String(index)}}`).join(' ');

    await expect(
      externalFileReferences(fixture.owner, text, 'local', libraryOf(fetchReference)),
    ).rejects.toThrow();
    expect(fetchReference).not.toHaveBeenCalled();
  });
});
