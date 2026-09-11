/**
 * **Agent 产出的图片，在对话流里就是一张看得见的图。**
 *
 * 用户原话：「我想看图片，对话消息看不到」「我根本在对话历史预览不到文件」。
 * 这一组守的全是行为：默认画不画得出来、缩略图走的是哪条路、摆几格、
 * 认不出的格式退不退得回去、没有提供方时会不会报错、放大那一程去了哪儿。
 * 文案与配色一个字都不断言。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { ThumbnailSourceProvider } from '@/features/conversation/ui/transcript/thumbnail-source.js';
import type { ArtifactThumbnail } from '@/platform/host/contracts/artifact-listings.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function frame(seq: number, event: Record<string, unknown>, runId = 'r1'): ServerFrame {
  return { v: 1, runId, seq, ts: seq, kind: 'event', event } as never;
}

function published(seq: number, id: string, name: string): ServerFrame {
  return frame(seq, {
    type: 'artifact.published',
    artifact: {
      id,
      name,
      kind: 'image',
      mediaType: 'image/png',
      bytes: 1_921_492,
      digest: `sha256-${id}`,
      createdAt: 1,
      labels: [],
      origin: { runId: 'r1' },
      locator: `blob://${id}`,
    },
  });
}

function fold(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

const READY: ArtifactThumbnail = { state: 'ready', mediaType: 'image/png', bytes: 'AAAA' };

function tiles(): readonly Element[] {
  return [...document.querySelectorAll('[data-image-tile]')];
}

function tile(id: string): Element | null {
  return document.querySelector(`[data-image-tile="${id}"]`);
}

function stateOf(id: string): string | null | undefined {
  return tile(id)?.getAttribute('data-image-tile-state');
}

interface Painted {
  readonly state: TranscriptState;
  readonly source: ReturnType<typeof vi.fn>;
  readonly retrieve: ReturnType<typeof vi.fn>;
}

function paint(
  frames: readonly ServerFrame[],
  thumbnail: (id: string) => Promise<ArtifactThumbnail> = async () => READY,
  extra: { onOpenArtifact?: (id: string) => void; sidePreviewId?: string } = {},
): Painted {
  const state = fold(frames);
  const source = vi.fn(thumbnail);
  const retrieve = vi.fn(async () => ({ mediaType: 'image/png', bytes: 'BBBB' }));
  render(
    <ThumbnailSourceProvider source={source}>
      <TranscriptPane
        transcript={state}
        session={undefined}
        onRetrieve={retrieve}
        {...(extra.onOpenArtifact === undefined ? {} : { onOpenFile: extra.onOpenArtifact })}
        {...(extra.sidePreviewId === undefined ? {} : { sidePreviewId: extra.sidePreviewId })}
      />
    </ThumbnailSourceProvider>,
  );
  return { state, source, retrieve };
}

describe('对话流里的图片产物', () => {
  it('缩略图**默认就画出来**，一次点击都不用', async () => {
    const painted = paint([published(1, 'a1', 'shots/page-99.png')]);

    await waitFor(() => {
      expect(stateOf('a1')).toBe('ready');
    });
    expect(painted.source).toHaveBeenCalledWith('a1');
    expect(tile('a1')?.querySelector('img')?.getAttribute('src')).toBe(
      'data:image/png;base64,AAAA',
    );
  });

  it('画缩略图这一程**不碰原件**——转录里不许出现 1.9 MB×N 那笔账', async () => {
    const painted = paint([
      published(1, 'a1', 'a.png'),
      published(2, 'a2', 'b.png'),
      published(3, 'a3', 'c.png'),
      published(4, 'a4', 'd.png'),
    ]);

    await waitFor(() => {
      expect(tiles()).toHaveLength(4);
    });
    expect(painted.retrieve).not.toHaveBeenCalled();
    expect(painted.source).toHaveBeenCalledTimes(4);
  });

  it('超过上限时留前三格 + 一格入口，省掉的份数如实说出来且点得进去', async () => {
    const openLibrary = vi.fn();
    const state = fold(
      Array.from({ length: 9 }, (_, index) =>
        published(index + 1, `a${String(index)}`, `${String(index)}.png`),
      ),
    );
    render(
      <ThumbnailSourceProvider source={async () => READY}>
        <TranscriptPane transcript={state} session={undefined} onOpenLibrary={openLibrary} />
      </ThumbnailSourceProvider>,
    );

    await waitFor(() => {
      expect(tiles()).toHaveLength(3);
    });
    const overflow = document.querySelector('[data-image-grid-overflow]');
    expect(overflow?.getAttribute('data-image-grid-overflow')).toBe('6');

    fireEvent.click(overflow!);
    expect(openLibrary).toHaveBeenCalledTimes(1);
  });

  it('**认不出的格式退回文件行**，不画一个打不开的图片框', async () => {
    paint([
      frame(1, {
        type: 'artifact.published',
        artifact: {
          id: 'psd',
          name: 'diagram.psd',
          kind: 'code',
          mediaType: 'application/octet-stream',
          bytes: 18,
          digest: 'sha256-psd',
          createdAt: 1,
          labels: [],
          origin: { runId: 'r1' },
          locator: 'blob://psd',
        },
      }),
    ]);

    await waitFor(() => {
      expect(document.querySelector('[data-inline-file="psd"]')).not.toBeNull();
    });
    expect(tiles()).toHaveLength(0);
  });

  it('**这套装配没接缩略图时退回文件行**，是降级不是错误', async () => {
    const state = fold([published(1, 'a1', 'page-99.png')]);
    render(<TranscriptPane transcript={state} session={undefined} />);

    expect(stateOf('a1')).toBe('none');
    expect(document.querySelector('[data-inline-file="a1"]')).not.toBeNull();
    expect(document.querySelector('[data-image-tile-placeholder]')).toBeNull();
  });

  it('宿主答"这一张出不来"时给占位，并指到一个真能点的地方', async () => {
    const open = vi.fn();
    paint([published(1, 'a1', 'huge.png')], async () => ({ state: 'unavailable' }), {
      onOpenArtifact: open,
    });

    await waitFor(() => {
      expect(stateOf('a1')).toBe('unavailable');
    });
    fireEvent.click(document.querySelector('[data-image-tile-fallback="a1"]')!);
    expect(open).toHaveBeenCalledWith('a1');
  });

  it('拿不到"去哪儿看原图"那一格时就不摆那个按钮', async () => {
    // 连取件口都没有的宿主：此时转录整条产物路径上一个"打开"的动作都够不到。
    const state = fold([published(1, 'a1', 'huge.png')]);
    render(
      <ThumbnailSourceProvider source={async () => ({ state: 'unavailable' })}>
        <TranscriptPane transcript={state} session={undefined} />
      </ThumbnailSourceProvider>,
    );

    await waitFor(() => {
      expect(stateOf('a1')).toBe('unavailable');
    });
    expect(document.querySelector('[data-image-tile-fallback]')).toBeNull();
    expect(document.querySelector('[data-image-tile-placeholder]')).not.toBeNull();
  });

  it('取件抛错时落到"未取到内容"那一档，不当成没有缩略图能力', async () => {
    paint([published(1, 'a1', 'page-99.png')], async () => {
      throw new Error('未知方法 library.thumbnail');
    });

    await waitFor(() => {
      expect(stateOf('a1')).toBe('failed');
    });
    expect(document.querySelector('[data-inline-file="a1"]')).toBeNull();
  });

  /**
   * **初稿那一格画错了，这一条把事实钉住。**
   *
   * 初稿的状态⑤是「被顶替的那一版降饱和留在原轮次」。转录不留它：
   * `rowHasSurface` 把 `status === 'superseded'` 的产物行整行滤掉（「一件事一张卡」
   * 是既有裁决），资料库那一路也按同一个集合去重。所以屏幕上能标的只有新的那一版，
   * 标的内容是"它顶替了上一版"。
   */
  it('被顶替的那一版不留在转录里，新的那一版标出"这是一次修改"', async () => {
    paint([
      published(1, 'v1', 'page-99.png'),
      published(2, 'v2', 'page-99.png'),
      frame(3, { type: 'artifact.superseded', id: 'v1', by: 'v2' }),
    ]);

    await waitFor(() => {
      expect(stateOf('v2')).toBe('ready');
    });
    expect(tile('v1')).toBeNull();
    expect(tile('v2')?.getAttribute('data-image-tile-change')).toBe('modified');
    expect(tile('v2')?.querySelector('[data-image-tile-badge]')).not.toBeNull();
  });

  it('新出现的那一版不摆标记——缺省不需要标记', async () => {
    paint([published(1, 'a1', 'page-99.png')]);

    await waitFor(() => {
      expect(stateOf('a1')).toBe('ready');
    });
    expect(tile('a1')?.getAttribute('data-image-tile-change')).toBe('added');
    expect(tile('a1')?.querySelector('[data-image-tile-badge]')).toBeNull();
  });

  it('格内容包在自己的一层里——不去猜按钮内部会不会替我们包一层', async () => {
    paint([published(1, 'a1', 'page-99.png')]);

    await waitFor(() => {
      expect(stateOf('a1')).toBe('ready');
    });
    const hit = tile('a1')!.querySelector('[data-image-tile-open]')!;
    expect([...hit.children].map((child) => child.getAttribute('data-image-tile-frame'))).toEqual([
      'true',
    ]);
  });
});

describe('放大查看', () => {
  async function opened(
    extra: { sidePreviewId?: string; onOpenArtifact?: (id: string) => void } = {},
  ) {
    const painted = paint(
      [published(1, 'a1', 'a.png'), published(2, 'a2', 'b.png'), published(3, 'a3', 'c.png')],
      async () => READY,
      extra,
    );
    await waitFor(() => {
      expect(tiles()).toHaveLength(3);
    });
    fireEvent.click(document.querySelector('[data-image-tile-open="a2"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-image-lightbox]')).not.toBeNull();
    });
    return painted;
  }

  function viewer(): Element {
    return document.querySelector('[data-image-lightbox]')!;
  }

  it('点一格就地放大，并把"来自第几格"写成字', async () => {
    await opened();

    expect(viewer().getAttribute('data-image-lightbox')).toBe('a2');
    expect(viewer().getAttribute('data-image-lightbox-index')).toBe('1');
    expect(
      viewer()
        .querySelector('[data-image-lightbox-origin]')
        ?.getAttribute('data-image-lightbox-origin'),
    ).toBe('2');
  });

  it('**放大才取原件**：缩略图先顶着，原件到位再换掉', async () => {
    const painted = await opened();

    expect(painted.retrieve).toHaveBeenCalledWith('a2');
    await waitFor(() => {
      expect(viewer().querySelector('img')?.getAttribute('data-image-lightbox-source')).toBe(
        'original',
      );
    });
  });

  it('Esc 关掉，左右键换一张', async () => {
    await opened();

    fireEvent.keyDown(viewer(), { key: 'ArrowRight' });
    await waitFor(() => {
      expect(viewer().getAttribute('data-image-lightbox')).toBe('a3');
    });

    fireEvent.keyDown(viewer(), { key: 'ArrowLeft' });
    await waitFor(() => {
      expect(viewer().getAttribute('data-image-lightbox')).toBe('a2');
    });

    fireEvent.keyDown(viewer(), { key: 'Escape' });
    await waitFor(() => {
      expect(document.querySelector('[data-image-lightbox]')).toBeNull();
    });
  });

  it('点关闭按钮同样收得回来', async () => {
    await opened();

    fireEvent.click(viewer().querySelector('[data-image-lightbox-close]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-image-lightbox]')).toBeNull();
    });
  });

  it('**与右侧预览栏互斥**：放大之前先把那一栏关掉', async () => {
    const state = fold([published(1, 'a1', 'a.png')]);
    const close = vi.fn();
    render(
      <ThumbnailSourceProvider source={async () => READY}>
        <TranscriptPane
          transcript={state}
          session={undefined}
          sidePreviewId="a1"
          onCloseSidePreview={close}
        />
      </ThumbnailSourceProvider>,
    );
    await waitFor(() => {
      expect(stateOf('a1')).toBe('ready');
    });

    fireEvent.click(document.querySelector('[data-image-tile-open="a1"]')!);

    expect(close).toHaveBeenCalledTimes(1);
  });
});
