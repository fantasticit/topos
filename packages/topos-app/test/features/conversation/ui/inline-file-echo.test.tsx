/**
 * **外部 Agent 改的文件，就在对话流里展开看。**
 *
 * 用户原话：「外部 agent 改的代码、改的图片，我要都能预览，否则我无法进行工作。」
 * 从前那一行只是个入口——点它把「我的文件」那一栏拉出来，视线离开对话。
 *
 * 这一组守的是**行为**，不是样子：卡在不在、点开取没取内容、预览按哪一档走、
 * 收起回没回去、取不到时说不说话。文案与配色一个字都不断言。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function frame(seq: number, event: Record<string, unknown>, runId = 'r1'): ServerFrame {
  return { v: 1, runId, seq, ts: seq, kind: 'event', event } as never;
}

function fold(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

function artifactOf(id: string, name: string, mediaType: string) {
  return {
    id,
    name,
    kind: 'code',
    mediaType,
    bytes: 42,
    digest: `sha256-${id}`,
    createdAt: 1,
    labels: [],
    origin: { runId: 'r1' },
    locator: `blob://${id}`,
  };
}

function card(id: string): Element | null {
  return document.querySelector(`[data-inline-file="${id}"]`);
}

function head(id: string): Element {
  return card(id)!.querySelector('button')!;
}

function stateOf(id: string): string | null | undefined {
  return card(id)?.getAttribute('data-inline-file-state');
}

describe('对话流里的内嵌文件回显', () => {
  it('折叠态先不取内容，点开才取，再点收回折叠态', async () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '改好了' }),
      frame(2, {
        type: 'artifact.published',
        artifact: artifactOf('a1', 'src/answer.ts', 'text/plain'),
      }),
    ]);
    const retrieve = vi.fn(async () =>
      Promise.resolve({ mediaType: 'text/plain', bytes: btoa('const answer = 42;') }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    expect(stateOf('a1')).toBe('collapsed');
    expect(retrieve).not.toHaveBeenCalled();

    fireEvent.click(head('a1'));
    await waitFor(() => {
      expect(stateOf('a1')).toBe('expanded');
    });
    expect(retrieve).toHaveBeenCalledWith('a1');
    expect(card('a1')?.getAttribute('data-inline-file-mode')).toBe('text');
    expect(card('a1')?.getAttribute('data-inline-file-open')).toBe('true');

    fireEvent.click(head('a1'));
    expect(stateOf('a1')).toBe('collapsed');
    expect(card('a1')?.getAttribute('data-inline-file-open')).toBe('false');

    // 收回来的内容不再重取：同一件产物在一条会话里只拉一次。
    fireEvent.click(head('a1'));
    await waitFor(() => {
      expect(stateOf('a1')).toBe('expanded');
    });
    expect(retrieve).toHaveBeenCalledTimes(1);
  });

  it('图片走图片那一档，二进制落到降级档', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('img', 'ui/hero.png', 'image/png'),
      }),
      frame(2, {
        type: 'artifact.published',
        artifact: artifactOf('bin', 'out/app.bin', 'application/octet-stream'),
      }),
    ]);
    const retrieve = vi.fn(async (id: string) =>
      Promise.resolve(
        id === 'img'
          ? { mediaType: 'image/png', bytes: btoa('PNG') }
          : { mediaType: 'application/octet-stream', bytes: btoa(' ') },
      ),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('img'));
    await waitFor(() => {
      expect(card('img')?.getAttribute('data-inline-file-mode')).toBe('image');
    });
    expect(card('img')?.querySelector('img')).not.toBeNull();

    fireEvent.click(head('bin'));
    await waitFor(() => {
      expect(card('bin')?.getAttribute('data-inline-file-mode')).toBe('degraded');
    });
    expect(card('bin')?.querySelector('[data-preview-degraded]')).not.toBeNull();
  });

  it('替换过的文件报成修改并给出改前那一版，新出现的文件只报新增', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('v1', 'src/a.ts', 'text/plain'),
      }),
      frame(2, {
        type: 'artifact.published',
        artifact: artifactOf('v2', 'src/a.ts', 'text/plain'),
      }),
      frame(3, { type: 'artifact.superseded', id: 'v1', by: 'v2' }),
      frame(4, {
        type: 'artifact.published',
        artifact: artifactOf('n1', 'src/b.ts', 'text/plain'),
      }),
    ]);
    const retrieve = vi.fn(async (id: string) =>
      Promise.resolve({ mediaType: 'text/plain', bytes: btoa(`BODY_${id}`) }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    expect(card('v2')?.getAttribute('data-inline-file-change')).toBe('modified');
    expect(card('n1')?.getAttribute('data-inline-file-change')).toBe('added');
    expect(card('v1')).toBeNull();

    fireEvent.click(head('v2'));
    await waitFor(() => {
      expect(card('v2')?.querySelector('[data-inline-file-versions]')).not.toBeNull();
    });
    expect(retrieve.mock.calls.map(([id]) => id)).toEqual(['v2', 'v1']);

    fireEvent.click(card('v2')!.querySelector('[data-inline-file-version="before"]')!);
    expect(
      card('v2')
        ?.querySelector('[data-inline-file-version="before"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('取不到内容时卡片落到失败态并给出一段说明，不停在加载中', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('gone', 'src/x.ts', 'text/plain'),
      }),
    ]);
    const retrieve = vi.fn(async () => Promise.reject(new Error('RETRIEVE_FAILED')));

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('gone'));
    await waitFor(() => {
      expect(stateOf('gone')).toBe('failed');
    });
    const failure = card('gone')?.querySelector('[data-inline-file-failure]');
    expect(failure).not.toBeNull();
    expect((failure?.textContent ?? '').trim().length).toBeGreaterThan(0);
  });

  it('没有取件口时退回原来的入口行，不摆一张点开永远加载的卡', () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('a1', 'src/a.ts', 'text/plain'),
      }),
    ]);

    render(<TranscriptPane transcript={state} session={undefined} />);

    expect(card('a1')).toBeNull();
    expect(document.querySelector('[data-artifact-card="a1"]')).not.toBeNull();
  });

  it('点开内嵌预览不会同时打开右侧预览栏，转录列宽度不变', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('a1', 'src/answer.ts', 'text/plain'),
      }),
    ]);
    const retrieve = vi.fn(async () =>
      Promise.resolve({ mediaType: 'text/plain', bytes: btoa('const answer = 42;') }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('a1'));
    await waitFor(() => {
      expect(stateOf('a1')).toBe('expanded');
    });
    // 右侧那一栏一开，转录列的栅格就从一栏变两栏——同一份内容并排两遍，列还被挤窄一半。
    expect(
      document.querySelector('[data-view="transcript"]')?.getAttribute('data-preview-open'),
    ).toBe('false');
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();
  });

  it('放大到右侧预览栏时内嵌那一份收起来，同一份内容同一时刻只出现一次', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('a1', 'src/answer.ts', 'text/plain'),
      }),
    ]);
    const retrieve = vi.fn(async () =>
      Promise.resolve({ mediaType: 'text/plain', bytes: btoa('const answer = 42;') }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('a1'));
    await waitFor(() => {
      expect(stateOf('a1')).toBe('expanded');
    });

    fireEvent.click(document.querySelector('[data-artifact-open="a1"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-preview-overlay]')).not.toBeNull();
    });
    expect(stateOf('a1')).toBe('collapsed');

    // 反过来也成立：再点开内嵌那一份，右侧那一栏让位。
    fireEvent.click(head('a1'));
    await waitFor(() => {
      expect(stateOf('a1')).toBe('expanded');
    });
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();
  });

  it('有前一版时默认停在差异档，增删改三类各自数得出来', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('v1', 'src/a.ts', 'text/plain'),
      }),
      frame(2, {
        type: 'artifact.published',
        artifact: artifactOf('v2', 'src/a.ts', 'text/plain'),
      }),
      frame(3, { type: 'artifact.superseded', id: 'v1', by: 'v2' }),
    ]);
    const retrieve = vi.fn(async (id: string) =>
      Promise.resolve({
        mediaType: 'text/plain',
        bytes: btoa(id === 'v1' ? 'keep\nold\ndrop\n' : 'keep\nnew\n'),
      }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('v2'));
    await waitFor(() => {
      expect(card('v2')?.getAttribute('data-inline-file-tab')).toBe('diff');
    });
    const diff = card('v2')?.querySelector('[data-diff-view]');
    expect(diff?.getAttribute('data-diff-status')).toBe('ready');
    // old → new 成对，算「改」；drop 无人接手，算「删」。
    expect(diff?.getAttribute('data-diff-changed')).toBe('1');
    expect(diff?.getAttribute('data-diff-removed')).toBe('1');
    expect(diff?.getAttribute('data-diff-added')).toBe('0');
    expect(card('v2')?.querySelectorAll('[data-diff-line="removed"]')).toHaveLength(2);
    expect(card('v2')?.querySelectorAll('[data-diff-line="added"]')).toHaveLength(1);
    expect(card('v2')?.querySelectorAll('[data-diff-paired="true"]')).toHaveLength(2);
  });

  it('切到改后就不再画差异，切回来又回到差异', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('v1', 'src/a.ts', 'text/plain'),
      }),
      frame(2, {
        type: 'artifact.published',
        artifact: artifactOf('v2', 'src/a.ts', 'text/plain'),
      }),
      frame(3, { type: 'artifact.superseded', id: 'v1', by: 'v2' }),
    ]);
    const retrieve = vi.fn(async (id: string) =>
      Promise.resolve({ mediaType: 'text/plain', bytes: btoa(`BODY_${id}`) }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('v2'));
    await waitFor(() => {
      expect(card('v2')?.querySelector('[data-diff-view]')).not.toBeNull();
    });

    fireEvent.click(card('v2')!.querySelector('[data-inline-file-version="after"]')!);
    expect(card('v2')?.getAttribute('data-inline-file-tab')).toBe('after');
    expect(card('v2')?.querySelector('[data-diff-view]')).toBeNull();
    expect(card('v2')?.querySelector('[data-preview-text]')).not.toBeNull();

    fireEvent.click(card('v2')!.querySelector('[data-inline-file-version="diff"]')!);
    expect(card('v2')?.querySelector('[data-diff-view]')).not.toBeNull();
  });

  it('图片没有逐行差异，差异那一档给出交代并指向改前改后两档', async () => {
    const state = fold([
      frame(1, { type: 'artifact.published', artifact: artifactOf('p1', 'ui/a.png', 'image/png') }),
      frame(2, { type: 'artifact.published', artifact: artifactOf('p2', 'ui/a.png', 'image/png') }),
      frame(3, { type: 'artifact.superseded', id: 'p1', by: 'p2' }),
    ]);
    const retrieve = vi.fn(async (id: string) =>
      Promise.resolve({ mediaType: 'image/png', bytes: btoa(`PNG_${id}`) }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('p2'));
    await waitFor(() => {
      expect(card('p2')?.querySelector('[data-diff-view]')).not.toBeNull();
    });
    expect(card('p2')?.querySelector('[data-diff-notice]')).not.toBeNull();
    expect(card('p2')?.querySelectorAll('[data-diff-line]')).toHaveLength(0);

    fireEvent.click(card('p2')!.querySelector('[data-inline-file-version="before"]')!);
    expect(card('p2')?.querySelector('img')).not.toBeNull();
  });

  it('新增文件没有可比的对象，不摆一排只会重复内容的页签', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('n1', 'src/b.ts', 'text/plain'),
      }),
    ]);
    const retrieve = vi.fn(async () =>
      Promise.resolve({ mediaType: 'text/plain', bytes: btoa('fresh') }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('n1'));
    await waitFor(() => {
      expect(stateOf('n1')).toBe('expanded');
    });
    expect(card('n1')?.querySelector('[data-inline-file-versions]')).toBeNull();
    expect(card('n1')?.querySelector('[data-diff-view]')).toBeNull();
    expect(card('n1')?.getAttribute('data-inline-file-change')).toBe('added');
  });
});

/*
 * **行内容那一层必须是我们自己的，不是猜 antd 的。**
 *
 * `inline-file-preview.module.css` 里此前写着 `.head > span`，注释还把假设写在上面：
 * 「antd 把 children 包在一层 span 里」。实测 DOM 证伪——antd Button 直接渲染 children，
 * 于是那条 `flex: 1 1 auto` 命中了 chevron / icon / name / meta **每一个**，四格等分整行，
 * 屏幕上是「图标在左五分之一、名字居中」的散架样子。
 *
 * 这条断言守的不是那一次的排版，而是**那一类错误**：只要行内容是按钮唯一的元素子节点，
 * 就没有任何一条选择器需要去猜别人的内部结构。同一个错误在执行日志那一屏也犯过一遍。
 */
it('行内容是按钮唯一的元素子节点，样式不依赖 antd 的内部结构', async () => {
  const state = fold([
    frame(1, {
      type: 'artifact.published',
      artifact: artifactOf('a1', 'src/answer.ts', 'text/plain'),
    }),
  ]);
  render(
    <TranscriptPane
      transcript={state}
      session={undefined}
      onRetrieve={async () => ({ mediaType: 'text/plain', bytes: btoa('x') })}
    />,
  );
  await waitFor(() => expect(card('a1')).not.toBeNull());
  const button = head('a1');
  expect(button.children).toHaveLength(1);
  expect(button.firstElementChild?.getAttribute('data-inline-file-row')).toBe('a1');
});

it('内嵌预览折叠头复用文件身份区，动作留在独立区域', async () => {
  const state = fold([
    frame(1, {
      type: 'artifact.published',
      artifact: artifactOf('deck', 'out/quarterly-review.pptx', 'application/octet-stream'),
    }),
  ]);
  render(
    <TranscriptPane
      transcript={state}
      session={undefined}
      onRetrieve={async () => ({ mediaType: 'application/octet-stream', bytes: btoa('x') })}
    />,
  );

  await waitFor(() => expect(card('deck')).not.toBeNull());
  expect(card('deck')?.querySelector('[data-file-type="presentation"]')).not.toBeNull();
  expect(card('deck')?.querySelector('[data-artifact-file-copy]')).not.toBeNull();
  expect(card('deck')?.querySelector('[data-inline-file-actions]')).not.toBeNull();
});

/*
 * **收起来必须回到它本来的样子。**
 *
 * 用户实测：两张并排的窄卡，把第一张展开再收起之后，第一张变成整行满宽、独占一行，
 * 第二张还是原来的窄卡。
 *
 * 成因不在宽度那几行样式上，而在**折叠只归零高度**：`.body` 的
 * `grid-template-rows: 0fr` 把高度收掉了，正文却仍留在 DOM 里，一张 2342 像素宽的图
 * 照旧把这张卡的 max-content 宽度撑满；产物棚是 `display: flex; flex-wrap: wrap`
 * （`app-transcript.module.css` 的 `.artifactShelf`），flex 基准取的正是那个宽度，
 * 于是这张卡吃掉一整行。样式文件自己在 `min-width` 那一段就写过同一句话——
 * 「折叠只把高度归零，内容仍在布局里贡献着那个最小宽度」，只是漏了另一根轴。
 *
 * 因此判据不是像素（jsdom 不做布局，量不出来），而是**结构逐字节一致**：折叠态的
 * DOM 与展开前完全相同，宽度就不可能不同。这一条比"宽度相等"更强，也更守得住。
 */
describe('折叠态在展开前后是同一个东西', () => {
  it('收起之后正文不再留在布局里，整张卡的结构与展开前逐字节一致', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('w1', 'out/wide.png', 'image/png'),
      }),
    ]);
    const retrieve = vi.fn(async () =>
      Promise.resolve({ mediaType: 'image/png', bytes: btoa('PNG_WIDE') }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    const before = card('w1')!.outerHTML;
    expect(card('w1')!.querySelector('[data-inline-file-body]')!.children).toHaveLength(0);

    fireEvent.click(head('w1'));
    await waitFor(() => {
      expect(stateOf('w1')).toBe('expanded');
    });
    // 展开时正文真的在：否则下面那条"收起后为空"什么都没证明。
    expect(card('w1')!.querySelector('[data-inline-file-body]')!.children.length).toBeGreaterThan(
      0,
    );

    fireEvent.click(head('w1'));
    expect(stateOf('w1')).toBe('collapsed');
    expect(card('w1')!.querySelector('[data-inline-file-body]')!.children).toHaveLength(0);
    expect(card('w1')!.outerHTML).toBe(before);
  });

  it('再次展开不重新取内容——收起只是把正文摘下来，不是把它丢掉', async () => {
    const state = fold([
      frame(1, {
        type: 'artifact.published',
        artifact: artifactOf('w2', 'out/wide.png', 'image/png'),
      }),
    ]);
    const retrieve = vi.fn(async () =>
      Promise.resolve({ mediaType: 'image/png', bytes: btoa('PNG_WIDE') }),
    );

    render(<TranscriptPane transcript={state} session={undefined} onRetrieve={retrieve} />);

    fireEvent.click(head('w2'));
    await waitFor(() => expect(stateOf('w2')).toBe('expanded'));
    fireEvent.click(head('w2'));
    fireEvent.click(head('w2'));
    await waitFor(() => expect(stateOf('w2')).toBe('expanded'));

    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(card('w2')!.querySelector('img')).not.toBeNull();
  });
});

/*
 * **那枚开合标记两态必须不一样。**
 *
 * 现场：收起之后箭头没有变回去——因为样式里那条 `transform: rotate(90deg)` 写在了
 * 光秃秃的 `.chevron` 上（`inline-file-preview.module.css`），**没有展开态那一层前缀**，
 * 于是两态都转了 90 度。这张卡没有别的形状变化，标记看不出开合，等于用户不知道自己
 * 点没点动。
 *
 * 判据放在 `data-*` 上而不是 CSS 上：旋转与字形都是表现，两态"读得出不同"才是行为。
 * 减少动态效果那一档不旋转、改换字形，两个字形由 JSX 按开合状态给出，因此同一条
 * `data-inline-file-chevron` 同时守住了两档。
 */
it('开合标记在收起与展开两态读得出不同', async () => {
  const state = fold([
    frame(1, { type: 'artifact.published', artifact: artifactOf('c1', 'src/c.ts', 'text/plain') }),
  ]);

  render(
    <TranscriptPane
      transcript={state}
      session={undefined}
      onRetrieve={async () => ({ mediaType: 'text/plain', bytes: btoa('x') })}
    />,
  );

  const marker = () => card('c1')!.querySelector('[data-inline-file-chevron]');
  expect(marker()?.getAttribute('data-inline-file-chevron')).toBe('closed');
  expect(head('c1').getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(head('c1'));
  await waitFor(() => expect(stateOf('c1')).toBe('expanded'));
  expect(marker()?.getAttribute('data-inline-file-chevron')).toBe('open');
  expect(head('c1').getAttribute('aria-expanded')).toBe('true');

  fireEvent.click(head('c1'));
  expect(marker()?.getAttribute('data-inline-file-chevron')).toBe('closed');
  expect(head('c1').getAttribute('aria-expanded')).toBe('false');
});

/*
 * **对象库认不出类型的图，照样要画得出来。**
 *
 * 取回的内容有时自称 `application/octet-stream`。预览正文把媒体类型直接拼进 `data:` URL，
 * 照抄这个自称得到的是一张永远画不出来的图——而文件名早就说了它是什么。这一条钉的是
 * 「文件名说得清时不许把图丢给降级档」。
 */
it('内容自称未知类型时，按文件名把图画出来', async () => {
  const state = fold([
    frame(1, {
      type: 'artifact.published',
      artifact: artifactOf('u1', 'out/page-99.png', 'image/png'),
    }),
  ]);

  render(
    <TranscriptPane
      transcript={state}
      session={undefined}
      onRetrieve={async () => ({ mediaType: 'application/octet-stream', bytes: btoa('PNGBYTES') })}
    />,
  );

  fireEvent.click(head('u1'));
  await waitFor(() => expect(stateOf('u1')).toBe('expanded'));

  const image = card('u1')!.querySelector('img');
  expect(image).not.toBeNull();
  expect(image!.getAttribute('src')?.startsWith('data:image/')).toBe(true);
  expect(card('u1')!.querySelector('[data-preview-degraded]')).toBeNull();
});
