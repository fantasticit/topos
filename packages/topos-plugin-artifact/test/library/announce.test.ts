import { afterEach, describe, expect, it } from 'vitest';

import { announcePublications } from '@/library';
import { createPreviewSeam, createTextExcerptProvider } from '@core/preview/index';
import type { UnknownAgentEvent } from '@core/protocol/events';

import { artifactFrameOf, type ArtifactView } from '@/artifact/view';

import { bytesOf, makeLibraryFixture, originOf, type LibraryFixture } from '../artifact/support';

/**
 * 发布宣告（design D8）：**协议上那两个事件的唯一发出点。**
 *
 * 在此之前它们是两个没有任何调用者的投影函数——协议里定义了、编解码测过了，
 * 而生产路径上一个都不发。这不是"暂时没用上"：收录与显式发布是产物**仅有的**
 * 两条产生路径，两条都不发，那两个事件就永远不会出现在任何一条真实的事件流里。
 *
 * 装成资料库的装饰器而不是在两条路径上各发一次，判据只有一条：
 * **两条路都要经过 `publish`**。在那里发，就不存在"新增第三条产生路径时忘了发"
 * 这种漏法——新路径要么经过它，要么根本造不出产物。
 */
let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

type Announced = UnknownAgentEvent;

/** 认回一条发布帧里的视图；认不出即用例失败。 */
function publishedOf(event: Announced | undefined): ArtifactView {
  const frame = event === undefined ? undefined : artifactFrameOf(event);
  if (frame?.kind !== 'published') {
    throw new Error('不是发布帧');
  }
  return frame.artifact;
}

interface Harness {
  readonly events: Announced[];
  readonly library: ReturnType<typeof announcePublications>;
}

function harness(current: LibraryFixture, withPreview: boolean): Harness {
  const events: Announced[] = [];
  const preview = createPreviewSeam({
    providers: [createTextExcerptProvider()],
    blobs: current.blobs,
  });
  return {
    events,
    library: announcePublications({
      library: current.library,
      emit: (event) => events.push(event),
      ...(withPreview ? { preview } : {}),
    }),
  };
}

describe('发布即宣告', () => {
  it('发布一件产物就发出一条发布帧，视图里是元数据而非内容', async () => {
    fixture = makeLibraryFixture('announce-publish');
    const { events, library } = harness(fixture, false);

    const artifact = await library.publish({
      content: bytesOf('结论正文'),
      name: 'report.md',
      labels: ['交付'],
      origin: originOf({ runId: 'run-9' }),
    });

    expect(events).toHaveLength(1);
    expect(publishedOf(events[0])).toMatchObject({
      id: artifact.id,
      name: 'report.md',
      bytes: artifact.bytes,
      digest: artifact.digest,
      locator: artifact.locator,
      labels: ['交付'],
      origin: { runId: 'run-9' },
    });
  });

  it('线上只有不透明定位符，没有任何下载地址——事件会被落进日志隔天回放', async () => {
    fixture = makeLibraryFixture('announce-no-url');
    const { events, library } = harness(fixture, false);

    await library.publish({ content: bytesOf('x'), name: 'a.bin', origin: originOf() });

    const wire = JSON.stringify(events[0]);
    expect(wire).not.toMatch(/https?:\/\//);
    expect(wire).not.toMatch(/"(url|href|downloadUrl)"/);
  });

  it('溯源上线的是运行标识，会话标识不上线——事件流本身已经属于某次会话', async () => {
    fixture = makeLibraryFixture('announce-origin');
    const { events, library } = harness(fixture, false);

    await library.publish({
      content: bytesOf('x'),
      name: 'a.txt',
      origin: originOf({ sessionId: 'sess-secret', runId: 'run-1', tool: 'artifact_publish' }),
    });

    expect(publishedOf(events[0]).origin).toEqual({ runId: 'run-1', tool: 'artifact_publish' });
    expect(JSON.stringify(events[0])).not.toContain('sess-secret');
  });

  it('声明了取代关系时，先发布后取代——接收方得先认识新的那一件', async () => {
    fixture = makeLibraryFixture('announce-supersede');
    const { events, library } = harness(fixture, false);
    const first = await library.publish({
      content: bytesOf('v1'),
      name: 'a.txt',
      origin: originOf(),
    });

    const second = await library.publish({
      content: bytesOf('v2'),
      name: 'a.txt',
      origin: originOf(),
      supersedes: first.id,
    });

    expect(events.map((event) => artifactFrameOf(event)?.kind)).toEqual([
      'published',
      'published',
      'superseded',
    ]);
    expect(artifactFrameOf(events[2]!)).toEqual({
      kind: 'superseded',
      id: first.id,
      by: second.id,
    });
  });

  it('没有取代关系就不发取代事件——版本链是声明的，不是推断的', async () => {
    fixture = makeLibraryFixture('announce-no-supersede');
    const { events, library } = harness(fixture, false);

    await library.publish({ content: bytesOf('v1'), name: 'a.txt', origin: originOf() });
    await library.publish({ content: bytesOf('v2'), name: 'a.txt', origin: originOf() });

    expect(events.every((event) => artifactFrameOf(event)?.kind === 'published')).toBe(true);
  });

  it('接了预览接缝时，摘要随事件一起上线', async () => {
    fixture = makeLibraryFixture('announce-preview');
    const { events, library } = harness(fixture, true);

    await library.publish({
      content: bytesOf('第一行\n第二行'),
      name: 'note.txt',
      origin: originOf(),
    });

    expect(publishedOf(events[0]).preview).toEqual({
      excerpt: '第一行\n第二行',
    });
  });

  it('没接预览接缝时照常发布、照常发事件，只是不带摘要——降级是可用状态', async () => {
    fixture = makeLibraryFixture('announce-degraded');
    const { events, library } = harness(fixture, false);

    const artifact = await library.publish({
      content: bytesOf('正文'),
      name: 'note.txt',
      origin: originOf(),
    });

    expect(artifact.name).toBe('note.txt');
    expect(publishedOf(events[0]).preview).toBeUndefined();
  });

  it('装饰器不吞掉资料库其余能力：检索、取回、墓碑都还在同一个对象上', async () => {
    fixture = makeLibraryFixture('announce-passthrough');
    const { library } = harness(fixture, false);
    const artifact = await library.publish({
      content: bytesOf('内容'),
      name: 'a.txt',
      origin: originOf(),
    });

    expect((await library.search()).map((entry) => entry.artifact.id)).toEqual([artifact.id]);
    expect(new TextDecoder().decode(await library.fetch(artifact.id))).toBe('内容');
    expect((await library.get(artifact.id)).kind).toBe('available');
  });
});
