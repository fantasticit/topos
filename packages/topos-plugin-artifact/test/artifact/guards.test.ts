import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_MEDIA_TYPE,
  assertArtifactName,
  digestOf,
  isArtifactError,
  kindOf,
  mediaTypeOf,
} from '@/artifact';
import { makeToolContext, type ToolContextFixture } from '@topos/core/testing';
import { createArtifactReadTool } from '@/tools';
import type { ToolContext, WorkspaceFs } from '@topos/core';

import { bytesOf, makeLibraryFixture, originOf, type LibraryFixture } from './support';

/**
 * 边角上的守卫。它们平时一条都不执行，出事时全靠它们——
 * 名称里一个没拦住的 `..` 就能让「取回到工作区」变成写到工作区之外。
 */
let fixture: LibraryFixture | undefined;
const toolBases: ToolContextFixture[] = [];

/** 真边界、真登记册；只在需要复现「盘写不进去」时替掉文件端口。 */
function toolContextOf(current: LibraryFixture, fs: WorkspaceFs = current.fs): ToolContext {
  const base = makeToolContext('guards');
  toolBases.push(base);
  return {
    ...base.ctx,
    blobs: current.blobs,
    fs,
    policy: { mode: 'workspace-write', workspaceRoot: current.root },
  };
}

afterEach(() => {
  for (const base of toolBases.splice(0)) {
    base.cleanup();
  }
  fixture?.cleanup();
  fixture = undefined;
});

describe('产物名称的守卫', () => {
  it('层级名称是合法的：收录时名称就是相对输出目录的路径', () => {
    expect(assertArtifactName('report/2024/q1.csv')).toBe('report/2024/q1.csv');
    // Windows 分隔符归一成 `/`：同一个文件在两个平台上不该得到两个名字。
    expect(assertArtifactName('report\\q1.csv')).toBe('report/q1.csv');
  });

  it.each([
    ['空串', ''],
    ['全空白', '   '],
    ['绝对路径', '/etc/passwd'],
    ['向上穿越', '../../etc/passwd'],
    ['夹在中间的向上穿越', 'a/../../b'],
    ['单点段', './a'],
    ['空段', 'a//b'],
    ['NUL', 'a\0b'],
  ])('%s 被拒绝', (_label, name) => {
    const failure = ((): unknown => {
      try {
        return assertArtifactName(name);
      } catch (error: unknown) {
        return error;
      }
    })();

    expect(isArtifactError(failure) && failure.code).toBe('INVALID_ARTIFACT_NAME');
  });

  it('非字符串一律拒绝：名称来自模型，一律当作不可信输入', () => {
    expect(() => assertArtifactName(42)).toThrow(/名称不合法/);
    expect(() => assertArtifactName(undefined)).toThrow(/名称不合法/);
  });
});

describe('溯源的守卫', () => {
  it.each([
    ['sessionId 为空', { sessionId: '', runId: 'r', via: 'publish' }],
    ['runId 为空', { sessionId: 's', runId: '', via: 'publish' }],
  ])('%s 时拒绝发布——溯源不完整的产物等于没有溯源', async (_label, origin) => {
    fixture = makeLibraryFixture('origin-guard');

    const failure = await fixture.library
      .publish({ content: bytesOf('x'), name: 'a.txt', origin: origin as never })
      .catch((error: unknown) => error);

    expect(isArtifactError(failure) && failure.code).toBe('INVALID_ARTIFACT_INPUT');
  });
});

describe('媒体类型与粗分类的推断', () => {
  it('认不出就落到通用类型，**照样收录**——后缀不参与「算不算产物」的判定', () => {
    expect(mediaTypeOf('model.q4_k_m.gguf')).toBe(DEFAULT_MEDIA_TYPE);
    expect(mediaTypeOf('READETC')).toBe(DEFAULT_MEDIA_TYPE);
    // 点开头的文件名整体是名字，不是后缀。
    expect(mediaTypeOf('.gitignore')).toBe(DEFAULT_MEDIA_TYPE);
    expect(kindOf(DEFAULT_MEDIA_TYPE)).toBe('other');
  });

  it('常见后缀各归各类', () => {
    expect(kindOf(mediaTypeOf('a.pdf'))).toBe('document');
    expect(kindOf(mediaTypeOf('a.pptx'))).toBe('document');
    expect(kindOf(mediaTypeOf('a.csv'))).toBe('data');
    expect(kindOf(mediaTypeOf('a.zip'))).toBe('archive');
    expect(kindOf(mediaTypeOf('a.py'))).toBe('code');
    expect(mediaTypeOf('recording.mp3')).toBe('audio/mpeg');
    expect(mediaTypeOf('demo.mp4')).toBe('video/mp4');
  });

  it('图像走前缀匹配：格式太多，逐个列举既列不全也没必要', () => {
    expect(kindOf('image/avif')).toBe('image');
    expect(kindOf('IMAGE/PNG')).toBe('image');
  });

  it('带参数的媒体类型按主类型判定，大小写与空白都不影响', () => {
    expect(kindOf('text/csv; charset=utf-8')).toBe('data');
    expect(kindOf('  APPLICATION/PDF  ')).toBe('document');
    expect(kindOf('')).toBe('other');
  });

  it('调用方显式给的类型盖过推断——推断只是缺省', async () => {
    fixture = makeLibraryFixture('explicit-kind');

    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'a.bin',
      kind: 'report',
      mediaType: 'application/vnd.custom',
      origin: originOf(),
    });

    expect(artifact.kind).toBe('report');
    expect(artifact.mediaType).toBe('application/vnd.custom');
  });
});

describe('内容摘要', () => {
  it('同样的字节给出同样的摘要，哪怕它是某个更大缓冲区的视图', async () => {
    const backing = new Uint8Array([9, 9, 1, 2, 3, 9, 9]);
    const view = backing.subarray(2, 5);

    expect(await digestOf(view)).toBe(await digestOf(new Uint8Array([1, 2, 3])));
  });

  it('空内容也有摘要——「什么都没有」同样是一份确定的内容', async () => {
    expect(await digestOf(new Uint8Array())).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('artifact_read 的边角', () => {
  it('id 为空是一次可读的失败，不是异常', async () => {
    fixture = makeLibraryFixture('read-empty-id');
    const tool = createArtifactReadTool({ library: fixture.library });

    const result = await tool.execute({ id: '   ' }, toolContextOf(fixture));

    expect(result.code).toBe('invalid-input');
  });

  it('写工作区失败时如实回报，且不谎称已经取回', async () => {
    fixture = makeLibraryFixture('read-write-fail');
    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'a.txt',
      origin: originOf(),
    });
    const tool = createArtifactReadTool({ library: fixture.library });

    const result = await tool.execute(
      { id: artifact.id },
      toolContextOf(fixture, {
        ...fixture.fs,
        writeBytes: async () => {
          throw new Error('磁盘满了');
        },
      }),
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('write-failed');
    expect(result.output).toContain('磁盘满了');
  });

  it('取内容的过程中出错时归为读失败，而不是含糊地说写失败', async () => {
    fixture = makeLibraryFixture('read-fetch-fail');
    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'a.txt',
      origin: originOf(),
    });
    // 对象在两次调用之间被别人删掉：索引还在，内容没了。
    await fixture.blobs.delete?.(artifact.locator);
    const tool = createArtifactReadTool({ library: fixture.library });

    const result = await tool.execute({ id: artifact.id }, toolContextOf(fixture));

    expect(result.code).toBe('read-failed');
  });
});
