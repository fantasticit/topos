import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME, OUTPUT_COLLECT_LIMIT, collectOutputDir } from '@/artifact';

import { bytesOf, makeLibraryFixture, originOf, textOf, type LibraryFixture } from './support';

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

    const { collected } = await collectOutputDir({
      library: fixture.library,
      fs: fixture.fs,
      dir: outDir(fixture),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
    });

    expect(collected).toHaveLength(1);
    expect(textOf(await fixture.library.fetch(collected[0]?.artifact.id ?? ''))).toBe(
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

/*
 * **交付目录里可能躺着的不只是交付物。**
 *
 * 实测形态：用户把一个解压出来的整包（含 `node_modules/`）放进了交付目录，一轮结束
 * 收录器把里面**每一个文件**收成一件产物——资料库一次涨到三万条，转录里那一轮下面
 * 挂了几千行文件名，模型自己说的话被整个挤出屏幕（`AppTranscript` 的窗口只有 400 行）。
 *
 * 闸门问的是**目录的体量**，而且问在读任何一个字节之前：一万份文件光是读进来算摘要
 * 就已经是这次事故的一半代价。
 */
describe('交付目录的体量闸门', () => {
  function fillOutDir(current: LibraryFixture, count: number): void {
    for (let index = 0; index < count; index += 1) {
      current.file(`out/pkg/node_modules/dep-${String(index)}/index.js`, `第 ${String(index)} 份`);
    }
  }

  it('文件数超过上限时一件都不收，并把超了多少说出来', async () => {
    fixture = makeLibraryFixture('flood');
    fillOutDir(fixture, OUTPUT_COLLECT_LIMIT + 1);

    const result = await collectOutputDir({
      library: fixture.library,
      fs: fixture.fs,
      dir: outDir(fixture),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
    });

    expect(result.collected).toEqual([]);
    expect(result.skipped).toEqual({
      files: OUTPUT_COLLECT_LIMIT + 1,
      limit: OUTPUT_COLLECT_LIMIT,
    });
    // 一件都没进库：整批不收，而不是收一半——收一半会让「交付齐不齐」变成掷骰子。
    expect(await fixture.library.search()).toEqual([]);
  });

  /*
   * **这个数本身要有人钉住。**
   *
   * 其余几条都拿 `OUTPUT_COLLECT_LIMIT` 去造文件数——常量一改，构造跟着改，于是把
   * 上限调成两万也一条不红（实测过）。规范里写的是 200（`specs/topos-artifacts/spec.md`），
   * 那就得有一条用**字面量**说话：201 份必须被挡下。
   */
  it('201 份就该挡下来——上限是 200，写死在这里', async () => {
    fixture = makeLibraryFixture('literal-limit');
    fillOutDir(fixture, 201);

    const result = await collectOutputDir({
      library: fixture.library,
      fs: fixture.fs,
      dir: outDir(fixture),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
    });

    expect(result.collected).toEqual([]);
    expect(result.skipped).toEqual({ files: 201, limit: 200 });
  });

  it('刚好等于上限时照收：闸门挡的是一棵目录树，不是一次多产几份', async () => {
    fixture = makeLibraryFixture('at-limit');
    fillOutDir(fixture, OUTPUT_COLLECT_LIMIT);

    const result = await collectOutputDir({
      library: fixture.library,
      fs: fixture.fs,
      dir: outDir(fixture),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
    });

    expect(result.collected).toHaveLength(OUTPUT_COLLECT_LIMIT);
    expect(result.skipped).toBeUndefined();
  });

  it('闸门在读字节之前就拦下：被挡的那一轮一个文件都没被读过', async () => {
    fixture = makeLibraryFixture('no-read');
    fillOutDir(fixture, OUTPUT_COLLECT_LIMIT + 1);
    const reads: string[] = [];

    await collectOutputDir({
      library: fixture.library,
      fs: {
        ...fixture.fs,
        readBytes: async (file: string) => {
          reads.push(file);
          return fixture?.fs.readBytes(file) ?? new Uint8Array();
        },
      },
      dir: outDir(fixture),
      origin: { sessionId: 'sess-1', runId: 'run-1' },
    });

    expect(reads).toEqual([]);
  });
});
