/**
 * **一轮的交付物再多，模型说的话也得在屏幕上。**
 *
 * 实测原话：「在工作区随便放个文件，对话内容就展示错乱了」。那位用户把一个解压出来
 * 的整包放进了交付目录，轮次末的收录器把里面每一个文件都收成了一件产物——转录里那一
 * 轮下面挂了上千行文件名，而 `AppTranscript` 的窗口只有 400 行，模型自己说的每个字都
 * 被挤了出去。
 *
 * 收录侧不设任何上限（那道闸门做过又撤了，见 `topos-artifact-collect-guard` 的 D1–D3b），
 * 所以这一侧是唯一的防线，而它**本来就独立成立**：存量工作区里已经躺着几万条记录，
 * 收录侧怎么改都救不了那些会话。
 *
 * **判据落在「画了几行」与「正文还在不在」上**，不落在文案上。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { transcriptFilesOf as transcriptFilesOfEntries } from '@/features/conversation/model/session-files.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TURN_FILE_LIMIT } from '@/features/conversation/model/transcript/transcript-files.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';
import { publishedFileFrame, supersededFileFrame } from '@/../test/fixtures/file-frames';
import { asFileEntries } from '@/../test/fixtures/file-entries';

const transcriptFilesOf = (rows: Parameters<typeof asFileEntries>[0], sessionId: string | null) =>
  transcriptFilesOfEntries(asFileEntries(rows), sessionId);

afterEach(cleanup);

function frame(seq: number, event: Record<string, unknown>, runId = 'r1'): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event } as never;
}

function artifactFrame(seq: number, index: number): ServerFrame {
  return frame(
    seq,
    publishedFileFrame({
      id: `a${String(index)}`,
      name: `pkg/node_modules/dep-${String(index)}/index.js`,
      kind: 'other',
      mediaType: 'application/octet-stream',
      bytes: 12,
      digest: `sha256-${String(index)}`,
      createdAt: index,
      labels: [],
      origin: { runId: 'r1' },
      locator: `blob://a${String(index)}`,
    }),
  );
}

/** 一轮里灌进 `count` 件产物，正文在最前面。 */
function floodedTurn(count: number): TranscriptState {
  const frames: ServerFrame[] = [
    frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
  ];
  for (let index = 0; index < count; index += 1) {
    frames.push(artifactFrame(index + 2, index));
  }
  return frames.reduce(applyFrame, emptyTranscript());
}

function cards(): number {
  return document.querySelectorAll('[data-session-file-card]').length;
}

function overflowCount(): string | undefined {
  return (
    document
      .querySelector('[data-session-file-overflow]')
      ?.getAttribute('data-session-file-overflow') ?? undefined
  );
}

describe('一轮的产物列表有上限', () => {
  it('上千件产物时只画上限那么多行', () => {
    render(<TranscriptPane transcript={floodedTurn(1200)} session={undefined} />);

    expect(cards()).toBe(TURN_FILE_LIMIT);
  });

  it('没画出来的那些有一行交代，且数得出还剩多少', () => {
    render(<TranscriptPane transcript={floodedTurn(1200)} session={undefined} />);

    expect(overflowCount()).toBe(String(1200 - TURN_FILE_LIMIT));
  });

  /*
   * **这一条才是「展示错乱」本身。**
   *
   * 折叠若发生在窗口截断之后（例如只在产物棚里裁），行早就把 400 行窗口占满了，
   * 正文在进棚之前就已经被 `windowRows` 丢掉。判据因此是正文在不在屏幕上，
   * 而不是棚里剩几行。
   */
  it('正文没有被产物挤出窗口', () => {
    render(<TranscriptPane transcript={floodedTurn(1200)} session={undefined} />);

    const text = document.querySelector('[data-view="transcript"]')?.textContent ?? '';
    expect(text.includes('写好了')).toBe(true);
  });

  /*
   * **那个属性的名字说的是「这一轮有几件产物」，折叠行不是产物。**
   *
   * 它是这一区唯一机器可读的件数出口；把折叠行算进去，10 件会写成 11——一个名字与值
   * 对不上的属性，迟早会被某处照着用。
   */
  it('产物区标注的件数不含折叠行', () => {
    render(<TranscriptPane transcript={floodedTurn(1200)} session={undefined} />);

    const shelf = document.querySelector('[data-turn-session-files]');
    expect(shelf?.getAttribute('data-turn-session-file-count')).toBe(String(TURN_FILE_LIMIT));
  });

  it('产物没到上限时一行不折，也没有那条交代行', () => {
    render(<TranscriptPane transcript={floodedTurn(3)} session={undefined} />);

    expect(cards()).toBe(3);
    expect(overflowCount()).toBeUndefined();
  });

  it('刚好等于上限时全部画出来', () => {
    render(<TranscriptPane transcript={floodedTurn(TURN_FILE_LIMIT)} session={undefined} />);

    expect(cards()).toBe(TURN_FILE_LIMIT);
    expect(overflowCount()).toBeUndefined();
  });

  /*
   * **Wire**：那一行说得出还剩多少，还得**去得了**。没有这一步，被折起来的产物在界面上
   * 就成了一个死胡同——用户看得见数字，点不开东西。
   */
  it('点折叠行打开资料库', () => {
    const opened: number[] = [];
    render(
      <TranscriptPane
        transcript={floodedTurn(1200)}
        session={undefined}
        onOpenLibrary={() => opened.push(1)}
      />,
    );

    const row = document.querySelector('[data-session-file-overflow]');
    fireEvent.click(row as Element);

    expect(opened).toHaveLength(1);
  });

  /*
   * **两路在实时会话里就已经同时活着，不是只有历史回放才有第二路。**
   *
   * 每收到一条交付事件，`live-state.ts` 除了往转录里插一行，还会把同一件
   * 产物塞进会话文件清单（带上 `runId`）；而 `AppTranscript`
   * 在没有 `historicalRunIds` 时会**回落到块自己的 runId** 去资料库取产物。也就是说
   * 同一批产物同时从两条路到达同一个块，去重是靠 id 的。
   *
   * **折叠一旦丢掉那些 id，去重就漏了**：被折起来的 1190 件从资料库那一路原样回来，
   * 既被当成"还在棚里的行"，又已经被折叠行计过一次——用户看到的份数是真实值的两倍。
   * 这条用例把两路同时点亮，是上面那几条（只点亮一路）盖不住的那一格。
   */
  it('同一批产物同时从实时与资料库到达时，份数不翻倍', () => {
    const count = 1200;
    const rows = Array.from({ length: count }, (_, index) => ({
      id: `a${String(index)}`,
      name: `pkg/node_modules/dep-${String(index)}.js`,
      kind: 'other',
      status: 'available',
      // 每行不同的字节数与名字：资料库那一侧本来就有一道按「字节 + 去后缀名」的
      // 折叠（`session-files.ts`），全用同一份大小会让这条用例测的是那道折叠。
      bytes: index + 1,
      createdAt: index,
      mediaType: 'application/octet-stream',
      sessionId: 's1',
      runId: 'r1',
    }));

    render(
      <TranscriptPane
        transcript={floodedTurn(count)}
        session={{
          sessionId: 's1',
          workspaceId: 'w1',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: {},
        }}
        files={transcriptFilesOf(rows, 's1')}
      />,
    );

    expect(cards()).toBe(TURN_FILE_LIMIT);
    expect(overflowCount()).toBe(String(count - TURN_FILE_LIMIT));
  });

  /*
   * **去重不能变成「只画转录里那几件」。**
   *
   * 上一条只挡得住"多算"：资料库那一路整个失效时，它的断言值与正确实现一模一样。
   * 这一条从反方向钉：资料库里有一件转录里没有的产物（丢帧、或那一件是别的路径发布
   * 的），它必须照样画出来。
   */
  it('资料库里多出来的那一件照样画得出来', () => {
    const state = [
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      artifactFrame(2, 0),
    ].reduce(applyFrame, emptyTranscript());

    render(
      <TranscriptPane
        transcript={state}
        session={{
          sessionId: 's1',
          workspaceId: 'w1',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: {},
        }}
        files={transcriptFilesOf(
          [
            {
              id: 'a0',
              name: 'out/dep-0.js',
              kind: 'other',
              status: 'available',
              bytes: 1,
              createdAt: 1,
              mediaType: 'application/octet-stream',
              sessionId: 's1',
              runId: 'r1',
            },
            {
              id: 'only-in-library',
              name: 'out/report.md',
              kind: 'document',
              status: 'available',
              bytes: 2,
              createdAt: 2,
              mediaType: 'text/markdown',
              sessionId: 's1',
              runId: 'r1',
            },
          ],
          's1',
        )}
      />,
    );

    // 转录里那一件 + 只在资料库里的那一件，各画一次，不多不少。
    expect(cards()).toBe(2);
  });

  /*
   * **产物行被窗口裁掉时，资料库那一路必须补上，不能连带被去重滤掉。**
   *
   * 屏幕上真正画的是裁窗之后那 400 行。一轮里产物行在前、后面跟着几百行内容时，产物行
   * 早被窗口切掉了——这时若还按折叠前的标识全集去滤，资料库那一路被滤成空，这一轮的
   * 产物**整块消失**，且没有任何一处说得出少了什么。
   *
   * 这一条与下一条（切在中间）是同一条判据的两半，判据的完整形态写在 `dedupeIdsByRunOf`
   * 上：**屏幕上已经有交代的那些产物**（画出来的行 ∪ 折叠行代表的那批）才参与去重。
   */
  it('产物行被窗口裁掉时，资料库那一路补得回来', () => {
    const frames: ServerFrame[] = [
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      artifactFrame(2, 0),
    ];
    for (let index = 0; index < 600; index += 1) {
      frames.push(
        frame(index + 3, {
          type: 'notice',
          level: 'info',
          code: 'topos.test.noise',
          message: `第 ${String(index)} 条`,
        }),
      );
    }

    render(
      <TranscriptPane
        transcript={frames.reduce(applyFrame, emptyTranscript())}
        session={{
          sessionId: 's1',
          workspaceId: 'w1',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: {},
        }}
        files={transcriptFilesOf(
          [
            {
              id: 'a0',
              name: 'out/report.md',
              kind: 'document',
              status: 'available',
              bytes: 12,
              createdAt: 1,
              mediaType: 'text/markdown',
              sessionId: 's1',
              runId: 'r1',
            },
          ],
          's1',
        )}
      />,
    );

    expect(cards()).toBe(1);
  });

  /*
   * **窗口切在这一轮的产物行中间那一档。**
   *
   * 折叠之后这一轮是「10 个真行 + 1 条折叠行」；窗口一切，前面几个真行没了，而折叠行
   * 说的仍是「另有 N - 10 份」——被切掉的那几件**既没画、也不在那个数里**。判据若是
   * 「这一轮还有没有产物行」这个开关，折叠行还在就把整轮滤掉，屏幕上于是静默少几件
   * （实测 20 件只认得出 12 件）。正确判据是并集：画出来的那几行 + 折叠行代表的那一批。
   */
  it('窗口切在产物行中间时，被切掉的那些由资料库补回来', () => {
    const count = 20;
    const frames: ServerFrame[] = [
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
    ];
    for (let index = 0; index < count; index += 1) {
      frames.push(artifactFrame(index + 2, index));
    }
    for (let index = 0; index < 395; index += 1) {
      frames.push(
        frame(index + count + 2, {
          type: 'notice',
          level: 'info',
          code: 'topos.test.noise',
          message: `第 ${String(index)} 条`,
        }),
      );
    }
    const rows = Array.from({ length: count }, (_, index) => ({
      id: `a${String(index)}`,
      name: `pkg/node_modules/dep-${String(index)}.js`,
      kind: 'other',
      status: 'available',
      bytes: index + 1,
      createdAt: index,
      mediaType: 'application/octet-stream',
      sessionId: 's1',
      runId: 'r1',
    }));

    render(
      <TranscriptPane
        transcript={frames.reduce(applyFrame, emptyTranscript())}
        session={{
          sessionId: 's1',
          workspaceId: 'w1',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: {},
        }}
        files={transcriptFilesOf(rows, 's1')}
      />,
    );

    // 屏幕上认得出的仍是全部 20 件：画 10 行，剩下的 10 件在折叠行里。
    expect(cards()).toBe(TURN_FILE_LIMIT);
    expect(overflowCount()).toBe(String(count - TURN_FILE_LIMIT));
  });

  /*
   * **历史回放走的是另一条路**：交付事件是 agent 事件、不进会话日志，
   * 于是重开一条旧会话时那一轮的产物是从资料库按 `runId` 查出来挂上去的
   * （`artifactRowsByBlockOf`）。两条路各折各的，漏一条的形态是"实时不刷屏、
   * 打开历史照样刷屏"。
   */
  it('历史回放挂上来的产物同样折叠', () => {
    const state = [frame(1, { type: 'message.delta', channel: 'answer', text: '第一轮完成' })]
      .map((one) => ({ ...one, runId: 'replay-s1' }))
      .reduce(applyFrame, emptyTranscript());
    const rows = Array.from({ length: 300 }, (_, index) => ({
      id: `h${String(index)}`,
      name: `out/dep-${String(index)}.js`,
      kind: 'other',
      status: 'available',
      bytes: 10,
      createdAt: index,
      mediaType: 'application/octet-stream',
      sessionId: 's1',
      runId: 'original-r1',
    }));

    render(
      <TranscriptPane
        transcript={state}
        session={{
          sessionId: 's1',
          workspaceId: 'w1',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: {},
        }}
        files={transcriptFilesOf(rows, 's1')}
        historicalRunIds={['original-r1']}
      />,
    );

    expect(cards()).toBe(TURN_FILE_LIMIT);
    expect(overflowCount()).toBe(String(300 - TURN_FILE_LIMIT));
  });
});

it('被替代版本不会从滞后的资料库列表重新补回卡片', () => {
  let state = floodedTurn(2);
  state = applyFrame(
    state,
    frame(
      9,
      supersededFileFrame('a0', { id: 'a1', name: 'pkg/node_modules/dep-1/index.js', bytes: 12 }),
    ),
  );
  const rows = [
    {
      id: 'a0',
      name: 'OLD',
      kind: 'code',
      status: 'available',
      bytes: 12,
      createdAt: 1,
      mediaType: 'text/html',
      sessionId: 'session',
      runId: 'r1',
    },
  ];
  render(
    <TranscriptPane
      transcript={state}
      session={{ sessionId: 'session', phase: 'idle', pendingRequests: [] } as never}
      files={transcriptFilesOf(rows, 'session')}
    />,
  );
  expect(document.querySelector('[data-session-file-card="a0"]')).toBeNull();
  expect(document.querySelector('[data-session-file-card="a1"]')).not.toBeNull();
});
