import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  COLLECT_ROUND_LIMIT,
  DEFAULT_OUTPUT_DIRNAME,
  collectLimitedMessageOf,
  collectOutputDir,
} from '@/artifact';

import { makeLibraryFixture, type LibraryFixture } from './support';

/**
 * 交付目录的两道护栏。
 *
 * 实测事故：一次任务把一棵构建产物树（**74,349 个文件**）放进了 `out/`，收录器一个
 * 不落地全收成产物——连访达写的 `.DS_Store` 都收了。资料库索引因此涨到 40 MB /
 * 61,162 条，其中 61,090 条来自同一个目录，打开那条会话直接白屏。
 *
 * 两道护栏各挡一头，**都不许悄悄少收**：
 *  1. 忽略清单挡的是「根本不是交付物」（判据是这个文件由谁写下）；
 *  2. 单轮上限挡的是体量，**收满即停**并发通知——不是那道被撤销的「整批不收」
 *     （`topos-artifact-collect-guard` 的 D1–D3b）。
 */
let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

function outDir(current: LibraryFixture): string {
  return path.join(current.root, DEFAULT_OUTPUT_DIRNAME);
}

async function collect(current: LibraryFixture, limit?: number) {
  return collectOutputDir({
    library: current.library,
    fs: current.fs,
    dir: outDir(current),
    origin: { sessionId: 'sess-1', runId: 'run-1' },
    ...(limit === undefined ? {} : { limit }),
  });
}

describe('忽略清单：工具与运行时自己写下的东西不是交付物', () => {
  it('操作系统留下的元数据文件不收，同目录的真交付照收', async () => {
    fixture = makeLibraryFixture('ignore-os');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/.DS_Store`, '  ');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/Thumbs.db`, ' ');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/report.csv`, 'a,b');

    const outcome = await collect(fixture);

    expect(outcome.collected.map((one) => one.artifact.name)).toEqual(['report.csv']);
    expect(outcome.skipped).toBe(0);
  });

  it('依赖树与版本控制目录整棵跳过，哪怕嵌在交付目录深处', async () => {
    fixture = makeLibraryFixture('ignore-dirs');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/site/node_modules/left-pad/index.js`, 'module.exports');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/site/.git/objects/ab/cdef`, 'x');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/site/__pycache__/main.cpython-311.pyc`, 'y');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/site/index.html`, '<!doctype html>');

    const outcome = await collect(fixture);

    expect(outcome.collected.map((one) => one.artifact.name)).toEqual(['site/index.html']);
  });

  it('名字里含忽略段但不是那一段的目录照收：判据是整段相等，不是子串', async () => {
    fixture = makeLibraryFixture('ignore-exact');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/node_modules_report/summary.md`, '# 报告');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/my.DS_Store.txt`, '说明');

    const outcome = await collect(fixture);

    expect(outcome.collected.map((one) => one.artifact.name).sort()).toEqual([
      'my.DS_Store.txt',
      'node_modules_report/summary.md',
    ]);
  });
});

describe('单轮上限：收满即停，并说得出还剩几份', () => {
  it('超过上限时收满即停，剩下的份数如实交出去', async () => {
    fixture = makeLibraryFixture('limit-stop');
    for (let index = 0; index < 7; index += 1) {
      fixture.file(
        `${DEFAULT_OUTPUT_DIRNAME}/f${String(index).padStart(2, '0')}.txt`,
        `第 ${index} 份`,
      );
    }

    const outcome = await collect(fixture, 3);

    expect(outcome.collected).toHaveLength(3);
    expect(outcome.skipped).toBe(4);
  });

  it('剩下的份数不把忽略掉的那些算进去：那个数字是给用户看的', async () => {
    fixture = makeLibraryFixture('limit-count');
    for (let index = 0; index < 5; index += 1) {
      fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/f${index}.txt`, `第 ${index} 份`);
    }
    for (let index = 0; index < 40; index += 1) {
      fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/deps/node_modules/p${index}/index.js`, `${index}`);
    }

    const outcome = await collect(fixture, 2);

    expect(outcome.collected).toHaveLength(2);
    expect(outcome.skipped).toBe(3);
  });

  it('没超过上限时一份不少，且不报"还剩几份"', async () => {
    fixture = makeLibraryFixture('limit-under');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`, 'a');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/b.txt`, 'b');

    const outcome = await collect(fixture, 2);

    expect(outcome.collected).toHaveLength(2);
    expect(outcome.skipped).toBe(0);
  });

  it('下一轮接着收：上一轮收过的不再重收，剩下的补上来', async () => {
    fixture = makeLibraryFixture('limit-resume');
    for (let index = 0; index < 5; index += 1) {
      fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/f${index}.txt`, `第 ${index} 份`);
    }

    const first = await collect(fixture, 2);
    const second = await collect(fixture, 2);
    const third = await collect(fixture, 2);

    expect(first.collected).toHaveLength(2);
    expect(second.collected).toHaveLength(2);
    expect(third.collected).toHaveLength(1);
    expect(third.skipped).toBe(0);
    const names = [first, second, third].flatMap((one) =>
      one.collected.map((item) => item.artifact.name),
    );
    expect(new Set(names).size).toBe(5);
  });

  it('缺省上限盖得住合法的大交付：三百份一次收完', async () => {
    fixture = makeLibraryFixture('limit-default');
    for (let index = 0; index < 300; index += 1) {
      fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/page-${index}.html`, `<p>${index}</p>`);
    }

    const outcome = await collect(fixture);

    expect(COLLECT_ROUND_LIMIT).toBeGreaterThanOrEqual(300);
    expect(outcome.collected).toHaveLength(300);
    expect(outcome.skipped).toBe(0);
  });
});

describe('超限通知的结构', () => {
  /**
   * 守的是**结构**不是文案（`control/rules/user-facing-copy.md` 与
   * `topos/no-presentation-assertion`）：三段各在不在、两个数字对不对、
   * 以及那个说不清的动词——第三段必须说「移出」，说「删除」是不可逆的建议。
   */
  it('说得出目录、两个数字，且下一步是移出而不是删除', () => {
    const message = collectLimitedMessageOf('out', 500, 73849);

    expect(message).toContain('out');
    expect(message).toContain('500');
    expect(message).toContain('73849');
    expect(message).toContain('移出');
    expect(message).not.toContain('删除');
  });
});
