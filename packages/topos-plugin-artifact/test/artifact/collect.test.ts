import { utimesSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME, collectOutputDir, type CollectedDigest } from '@/artifact';

import {
  FIXTURE_EPOCH,
  bytesOf,
  makeLibraryFixture,
  originOf,
  textOf,
  type LibraryFixture,
} from './support';

/**
 * design D1「约定输出目录」。
 *
 * 收录的边界要同时守住两头：目录**之外**的东西一个都不能进来（否则资料库被临时脚本、
 * 依赖目录与日志淹没），目录**之内**的东西一个都不能漏（否则一个后缀不常见的成品
 * 会静默消失，而没人会去找一个从未出现过的东西）。
 */
let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

function outDir(current: LibraryFixture): string {
  return path.join(current.root, DEFAULT_OUTPUT_DIRNAME);
}

async function collect(
  current: LibraryFixture,
  origin = originOf({ via: 'output-dir' }),
): Promise<readonly string[]> {
  const collected = await collectOutputDir({
    library: current.library,
    fs: current.fs,
    dir: outDir(current),
    origin: { sessionId: origin.sessionId, runId: origin.runId },
  });
  return collected.collected.map((item) => item.artifact.name);
}

describe('约定输出目录的收录', () => {
  it('只有输出目录里的文件成为产物：临时脚本、日志与依赖目录一概不进', async () => {
    fixture = makeLibraryFixture('scope');
    fixture.file('out/report.csv', 'a,b\n1,2\n');
    fixture.file('scratch.py', 'print(1)');
    fixture.file('build.log', '...');
    fixture.file('node_modules/pkg/index.js', 'module.exports={}');

    const names = await collect(fixture);

    expect(names).toEqual(['report.csv']);
  });

  it('目录还没被用过时收录到零个，不是错误——那是最常见的正常状态', async () => {
    fixture = makeLibraryFixture('empty');
    fixture.file('note.txt', '只是随手记的');

    expect(await collect(fixture)).toEqual([]);
    expect(await fixture.library.search()).toEqual([]);
  });

  it('后缀不常见的交付物照样被收录——收录不依赖后缀判断', async () => {
    fixture = makeLibraryFixture('extension');
    fixture.file('out/model.q4_k_m.gguf', '权重');
    fixture.file('out/dataset.parquet', '列存');
    fixture.file('out/READETC', '连后缀都没有');

    const names = await collect(fixture);

    expect([...names].sort()).toEqual(['READETC', 'dataset.parquet', 'model.q4_k_m.gguf']);
  });

  it('认不出的媒体类型落到 other，但内容一字不差地存下来了', async () => {
    fixture = makeLibraryFixture('unknown-type');
    fixture.file('out/thing.q4_k_m.gguf', '权重');

    await collect(fixture);
    const [entry] = await fixture.library.search();

    expect(entry?.artifact.kind).toBe('other');
    expect(entry?.artifact.mediaType).toBe('application/octet-stream');
    expect(textOf(await fixture.library.fetch(entry?.artifact.id ?? ''))).toBe('权重');
  });

  it('子目录的层级保留在名称里，不被压平', async () => {
    fixture = makeLibraryFixture('nested');
    fixture.file('out/report/2024/q1.csv', 'x');
    fixture.file('out/report/2024/q2.csv', 'y');

    expect([...(await collect(fixture))].sort()).toEqual([
      'report/2024/q1.csv',
      'report/2024/q2.csv',
    ]);
  });

  it('溯源记成「收录」而不是「发布」：两条路径的可信度不同，不能混', async () => {
    fixture = makeLibraryFixture('via');
    fixture.file('out/a.txt', 'x');

    await collect(fixture);
    const [entry] = await fixture.library.search();

    expect(entry?.artifact.origin.via).toBe('output-dir');
  });
});

describe('写到一半的文件不被收录', () => {
  it('轮次进行中不发生扫描：文件写了一半时资料库里什么都没有', async () => {
    fixture = makeLibraryFixture('partial');

    // 模型正在写这个文件，只写了前半段。此刻没有任何收录动作发生——
    // 收录是轮次末的一次扫描，不是文件写入时的监听。
    fixture.file('out/report.csv', '前半段');

    expect(await fixture.library.search()).toEqual([]);
  });

  it('轮次结束时扫描拿到的是写完的内容，不是中途那半截', async () => {
    fixture = makeLibraryFixture('complete');
    fixture.file('out/report.csv', '前半段');
    // 轮次还在进行，文件继续被写。
    fixture.file('out/report.csv', '前半段。后半段。收尾。');

    const collected = await collectOutputDir({
      library: fixture.library,
      fs: fixture.fs,
      dir: outDir(fixture),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
    });

    expect(collected.collected).toHaveLength(1);
    expect(textOf(await fixture.library.fetch(collected.collected[0]?.artifact.id ?? ''))).toBe(
      '前半段。后半段。收尾。',
    );
  });

  it('一次扫描只产出一个版本：中途的每一次写入都不留下自己的快照', async () => {
    fixture = makeLibraryFixture('one-version');
    fixture.file('out/report.csv', '一');
    fixture.file('out/report.csv', '二');
    fixture.file('out/report.csv', '三');

    await collect(fixture);

    expect(await fixture.records()).toHaveLength(1);
  });
});

describe('重复扫描不制造版本噪声', () => {
  it('内容没变时再扫一遍不产生新版本——否则安静躺着的成品会在十轮后变成十一版', async () => {
    fixture = makeLibraryFixture('idempotent');
    fixture.file('out/a.txt', '成品');

    await collect(fixture);
    fixture.clock += 1000;
    const second = await collect(fixture);

    expect(second).toEqual([]);
    expect(await fixture.records()).toHaveLength(1);
  });

  it('内容变了才产出新版本，且自动串上上一版', async () => {
    fixture = makeLibraryFixture('changed');
    fixture.file('out/a.txt', '第一版');
    await collect(fixture);

    fixture.clock += 1000;
    fixture.file('out/a.txt', '第二版');
    await collect(fixture);

    const heads = await fixture.library.search();
    expect(heads).toHaveLength(1);
    expect(textOf(await fixture.library.fetch(heads[0]?.artifact.id ?? ''))).toBe('第二版');
    expect(await fixture.library.history(heads[0]?.artifact.id ?? '')).toHaveLength(2);
  });

  it('已经发布过相同内容时不再收录——否则同一文件会以两个名字各出现一次', async () => {
    fixture = makeLibraryFixture('same-digest');
    fixture.file('out/报告.md', '同一份');
    await fixture.library.publish({
      content: bytesOf('同一份'),
      name: '报告',
      origin: originOf({ sessionId: 'sess-1', runId: 'run-1', via: 'publish' }),
    });

    expect(await collect(fixture)).toEqual([]);
    expect(await fixture.library.search()).toHaveLength(1);
  });

  /*
   * **`out/` 是工作区级的，不是会话级的。**
   *
   * 「这份内容已经在库里了」此前多问了一句"是不是我这个会话收的"。于是同一个工作区里
   * 开第二个会话，它第一轮结束扫一遍目录，就把上一个会话留在 `out/` 里的**每一个文件**
   * 当成新产物重发一遍——实测原话：「我发起了两个任务，在任务 b 里看到了任务 a 的产物
   * 报告」「out 里只有 4 份文件，但是资料库里显示了 6 份」。
   *
   * 「这份东西收过没有」问的是**内容在不在库里**，而资料库本身就是工作区级的；
   * 「这一版取代谁」才是会话内的问题，那一条留在 `resolveAutoSupersedes` 里没动。
   */
  it('换一个会话再扫同一个目录时不重收——那个目录是整个工作区共用的', async () => {
    fixture = makeLibraryFixture('cross-session');
    fixture.file('out/a.txt', '甲');
    fixture.file('out/b.txt', '乙');

    const first = await collect(fixture, originOf({ sessionId: 'sess-1', runId: 'run-1' }));
    const second = await collect(fixture, originOf({ sessionId: 'sess-2', runId: 'run-2' }));

    expect(first).toEqual(['a.txt', 'b.txt']);
    // 第二个会话一件都不该收：文件一个字没改，只是换了个人来扫。
    expect(second).toEqual([]);
    expect(await fixture.records()).toHaveLength(2);
  });
});

/**
 * **收录不改名，但格式仍要认出来。**
 *
 * 目录里的文件名是别人（`Bash`、`Write`、用户自己）写下的，收录器无权改它——
 * 改了之后模型下一轮按原名去读就找不到。但「叫什么」与「是什么」是两件事：
 * 一份没有后缀的 PNG，名字照旧，媒体类型该由字节说了算。少了这一条，它在界面上
 * 只有一个图标，而字节明明说得清它是一张图。
 */
describe('收录时的格式认定', () => {
  it('没有后缀的文件：名字原样，媒体类型由内容认定', async () => {
    fixture = makeLibraryFixture('collect-sniff');
    fixture.file(
      `${DEFAULT_OUTPUT_DIRNAME}/chart`,
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    );

    const [collected] = (
      await collectOutputDir({
        library: fixture.library,
        fs: fixture.fs,
        dir: outDir(fixture),
        origin: originOf(),
      })
    ).collected;

    expect(collected?.artifact.name).toBe('chart');
    expect(collected?.artifact.mediaType).toBe('image/png');
    expect(collected?.artifact.kind).toBe('image');
  });
});

/**
 * **收录挂在每一个轮次的末尾，而它整个在 `runTurn` 的关键路径上。**
 *
 * 实测事故：一个交付目录里躺进了整棵克隆的仓库（74,349 个文件 / 754MB），于是每一轮
 * 结束都要把这些字节重读一遍、重算一遍摘要。用户看到的是「模型已经把话说完了，任务却
 * 结束不了，必须按一次停止才能发下一句」——因为运行不收场，会话相位就停在运行中，
 * 新提交一律被判忙入队，而队列泵只认排队中的会话，够不着它。
 *
 * 摘要缓存的判据是**尺寸与修改时刻**：内容真变了这两样必变其一（同一毫秒内的改写
 * 由尺寸兜住，尺寸不变的改写由时刻兜住），而 `touch` 一下不该重收——那一条由
 * 「内容没变时再扫一遍不产生新版本」守着，此处不重复。
 */
describe('重扫不重读', () => {
  function countingFs(base: LibraryFixture['fs']): {
    readonly fs: LibraryFixture['fs'];
    readonly reads: string[];
  } {
    const reads: string[] = [];
    return {
      fs: {
        ...base,
        readBytes: async (absolutePath: string): Promise<Uint8Array> => {
          reads.push(absolutePath);
          return base.readBytes(absolutePath);
        },
      },
      reads,
    };
  }

  async function collectWith(
    current: LibraryFixture,
    fs: LibraryFixture['fs'],
    digests: Map<string, CollectedDigest>,
  ): Promise<readonly string[]> {
    const collected = await collectOutputDir({
      library: current.library,
      fs,
      dir: outDir(current),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
      digests,
    });
    return collected.collected.map((item) => item.artifact.name);
  }

  it('内容没动的文件第二轮一个字节都不再读', async () => {
    fixture = makeLibraryFixture('rescan-cached');
    fixture.file('out/report.csv', 'a,b\n1,2\n');
    fixture.file('out/deps/pkg/index.js', 'module.exports={}');
    const digests = new Map<string, CollectedDigest>();
    const counting = countingFs(fixture.fs);

    await collectWith(fixture, counting.fs, digests);
    const firstRound = counting.reads.length;
    counting.reads.length = 0;
    const second = await collectWith(fixture, counting.fs, digests);

    expect(firstRound).toBe(2);
    expect(second).toEqual([]);
    expect(counting.reads).toEqual([]);
  });

  it('改过的那一个照样重收，没改的那些仍然不读', async () => {
    fixture = makeLibraryFixture('rescan-changed');
    const changing = fixture.file('out/report.csv', '第一版');
    fixture.file('out/deps/pkg/index.js', 'module.exports={}');
    const digests = new Map<string, CollectedDigest>();
    const counting = countingFs(fixture.fs);
    await collectWith(fixture, counting.fs, digests);

    fixture.clock += 1000;
    fixture.file('out/report.csv', '第二版，长度也不一样');
    counting.reads.length = 0;
    const second = await collectWith(fixture, counting.fs, digests);

    expect(second).toEqual(['report.csv']);
    expect(counting.reads).toEqual([changing]);
  });

  /*
   * **尺寸这一半单独守着。**
   *
   * 第一版只有「改过的那一个照样重收」，而那条用例里新内容的长度也变了——于是把判据
   * 砍成只看尺寸，16 条用例一条都不红（变异检验实测）。同长度改写是常态（改一个数字、
   * 换一个字），少了修改时刻这一半，那样的成品此后永远不会再被收录。
   */
  it('尺寸一样、只有修改时刻变了的那个也要重收', async () => {
    fixture = makeLibraryFixture('rescan-same-size');
    const changing = fixture.file('out/report.csv', '第一版');
    const digests = new Map<string, CollectedDigest>();
    const counting = countingFs(fixture.fs);
    await collectWith(fixture, counting.fs, digests);

    fixture.clock += 1000;
    fixture.file('out/report.csv', '第二版');
    const later = new Date(FIXTURE_EPOCH + 60_000);
    utimesSync(changing, later, later);
    counting.reads.length = 0;
    const second = await collectWith(fixture, counting.fs, digests);

    expect(second).toEqual(['report.csv']);
    expect(counting.reads).toEqual([changing]);
  });

  it('没给缓存时逐字与从前相同：这一格是可选的，缺席即每轮全读', async () => {
    fixture = makeLibraryFixture('rescan-nocache');
    fixture.file('out/report.csv', 'a,b\n1,2\n');
    const counting = countingFs(fixture.fs);

    await collectOutputDir({
      library: fixture.library,
      fs: counting.fs,
      dir: outDir(fixture),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
    });
    counting.reads.length = 0;
    await collectOutputDir({
      library: fixture.library,
      fs: counting.fs,
      dir: outDir(fixture),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
    });

    expect(counting.reads).toHaveLength(1);
  });
});
