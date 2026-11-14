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
import type { FileThumbnail as ArtifactThumbnail } from '@/platform/host/contracts/file-thumbnail.js';
import type { ServerFrame } from '@topos/core/protocol';
import { publishedFileFrame, supersededFileFrame } from '@/../test/fixtures/file-frames';

afterEach(cleanup);

function frame(seq: number, event: Record<string, unknown>, runId = 'r1'): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event } as never;
}

function published(seq: number, id: string, name: string): ServerFrame {
  return frame(
    seq,
    publishedFileFrame({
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
    }),
  );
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
  extra: {
    onOpenFile?: (id: string) => void;
    sidePreviewId?: string;
    /** 取原件那条路。缺省答一份图片——那正是"缩不出来就顶上"的常态。 */
    retrieve?: () => Promise<{ mediaType: string; bytes: string } | undefined>;
  } = {},
): Painted {
  const state = fold(frames);
  const source = vi.fn(thumbnail);
  const retrieve = vi.fn(
    extra.retrieve ?? (async () => ({ mediaType: 'image/png', bytes: 'BBBB' })),
  );
  render(
    <ThumbnailSourceProvider source={source}>
      <TranscriptPane
        transcript={state}
        session={undefined}
        onRetrieve={retrieve}
        {...(extra.onOpenFile === undefined ? {} : { onOpenFile: extra.onOpenFile })}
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

  /**
   * **这一轮产出几张就摆几张，一张都不藏。**
   *
   * 此前这里是"留前三格 + 一格『另有 6 张，去文件页看』"。那个上限买到的是一行
   * 固定高度，代价是用户要去另一个地方才看得到自己这一轮的产出——而那正是这一块
   * 当初存在的理由。现在是一整轨，两端各一颗翻页钮。
   */
  it('一轮里的图全部摆进轨里，没有一格是入口', async () => {
    const state = fold(
      Array.from({ length: 9 }, (_, index) =>
        published(index + 1, `a${String(index)}`, `${String(index)}.png`),
      ),
    );
    render(
      <ThumbnailSourceProvider source={async () => READY}>
        <TranscriptPane transcript={state} session={undefined} onOpenLibrary={vi.fn()} />
      </ThumbnailSourceProvider>,
    );

    await waitFor(() => {
      expect(tiles()).toHaveLength(9);
    });
    expect(document.querySelector('[data-image-grid-overflow]')).toBeNull();
  });

  /**
   * **没滚到的那些不去取。**
   *
   * 一轮可以产出几十张图，而轨上同时看得见的只有三四张。全都摆出来**不等于**全都
   * 下载下来——判据落在"宿主那条取缩略图的方法被调了几次"上，而不是屏幕上画了什么。
   *
   * jsdom 里没有 `IntersectionObserver`，那一档的约定是恒为可见（见 `use-on-screen.ts`）；
   * 所以这里现造一个：只报头两格可见，其余不报。
   */
  it('只为看得见的那几格去取缩略图', async () => {
    const seen = new Set<Element>();
    class Observer {
      constructor(
        private readonly notify: (entries: { target: Element; isIntersecting: boolean }[]) => void,
      ) {}
      observe(node: Element) {
        this.notify([
          { target: node, isIntersecting: seen.size < 2 && seen.add(node) !== undefined },
        ]);
      }
      disconnect() {}
      unobserve() {}
    }
    const original = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = Observer as never;
    try {
      const source = vi.fn(async () => READY);
      const state = fold(
        Array.from({ length: 9 }, (_, index) =>
          published(index + 1, `a${String(index)}`, `${String(index)}.png`),
        ),
      );
      render(
        <ThumbnailSourceProvider source={source}>
          <TranscriptPane transcript={state} session={undefined} onOpenLibrary={vi.fn()} />
        </ThumbnailSourceProvider>,
      );

      await waitFor(() => {
        expect(tiles()).toHaveLength(9);
      });
      expect(source).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.IntersectionObserver = original;
    }
  });

  it('**认不出的格式退回文件行**，不画一个打不开的图片框', async () => {
    paint([
      frame(
        1,
        publishedFileFrame({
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
        }),
      ),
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

  /**
   * **占位那一档的判据变了**：宿主缩不出来已经不够，还要连原件这条退路也走不通
   *（见下面「宿主答不出缩略图时」那一组）。这里让取件返回一份非图片来把退路堵死，
   * 问的仍是同一件事——真到了摆占位的那一刻，那个按钮指得到一个能点的地方。
   */
  it('连原件都顶不上时给占位，并指到一个真能点的地方', async () => {
    const open = vi.fn();
    paint([published(1, 'a1', 'huge.png')], async () => ({ state: 'unavailable' }), {
      onOpenFile: open,
      retrieve: async () => ({ mediaType: 'application/octet-stream', bytes: 'BBBB' }),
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

  it('取件抛错、且原件也顶不上时落到"未取到内容"那一档，不当成没有缩略图能力', async () => {
    paint(
      [published(1, 'a1', 'page-99.png')],
      async () => {
        throw new Error('未知方法 fixture.thumbnail');
      },
      { retrieve: async () => undefined },
    );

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
      frame(
        3,
        supersededFileFrame('v1', { id: 'v2', name: 'page-99.png', mediaType: 'image/png' }),
      ),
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
  async function opened(extra: { sidePreviewId?: string; onOpenFile?: (id: string) => void } = {}) {
    const painted = paint(
      [published(1, 'a1', 'a.png'), published(2, 'a2', 'b.png'), published(3, 'a3', 'c.png')],
      async () => READY,
      extra,
    );
    const trigger = await waitFor(() => {
      expect(tiles()).toHaveLength(3);
      const button = document.querySelector('[data-image-tile-open="a2"]');
      expect(button).not.toBeNull();
      return button!;
    });
    fireEvent.click(trigger);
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

/**
 * **宿主缩不出来，不等于用户看不到图。**
 *
 * 宿主那一侧只解得了 PNG，且超过 256 KiB 才走重编码（`image-preview.ts` 自己写着：
 * JPEG 的 DCT 解码不是几十行能写对的东西）。用户报的现象就是这个：一屏 JPEG 全是
 * 「无法生成这张图的缩略图」。而 webview 本来就会解 JPEG——预览栏走的就是这条路。
 */
describe('宿主答不出缩略图时', () => {
  function bigFrame(seq: number, id: string, bytes: number) {
    return frame(
      seq,
      publishedFileFrame({
        id,
        name: `${id}.jpg`,
        kind: 'image',
        mediaType: 'image/jpeg',
        bytes,
        digest: `sha256-${id}`,
        createdAt: 1,
        labels: [],
        origin: { runId: 'r1' },
        locator: `blob://${id}`,
      }),
    );
  }

  it('缩不出来就取原件顶上，屏幕上仍是一张图', async () => {
    const painted = paint([published(1, 'a1', 'theme/ba-jun-tu.jpg')], async () => ({
      state: 'unavailable',
    }));

    await waitFor(() => {
      expect(stateOf('a1')).toBe('ready');
    });
    expect(tile('a1')?.querySelector('img')?.getAttribute('src')).toBe(
      'data:image/png;base64,BBBB',
    );
    expect(painted.retrieve).toHaveBeenCalledWith('a1');
  });

  /** 取件口本身抛错（老宿主不认识那条方法）时也走同一条退路。 */
  it('取缩略图那条路整个失败，照样退回原件', async () => {
    paint([published(1, 'a1', 'theme/ba-jun-tu.jpg')], async () => {
      throw new Error('未知方法');
    });

    await waitFor(() => {
      expect(stateOf('a1')).toBe('ready');
    });
  });

  /**
   * **退路有封顶**：一张几十兆的原图搬进 webview 只会把整条对话卡住，
   * 那一档仍旧摆占位——说得出多大、指得出下一步。
   */
  it('原件太大时不搬，仍旧是占位', async () => {
    const painted = paint([bigFrame(1, 'a1', 40 * 1024 * 1024)], async () => ({
      state: 'unavailable',
    }));

    await waitFor(() => {
      expect(stateOf('a1')).toBe('unavailable');
    });
    expect(painted.retrieve).not.toHaveBeenCalled();
  });
});
