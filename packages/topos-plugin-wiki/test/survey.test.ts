/**
 * **勘察：`wiki_status` 与 `wiki_organize` 共吃的那一份事实。**
 *
 * 本文件盯的是三处"绿了也可能是假的"：
 *
 *  1. **`initialized: false` 与"没有源"必须分得开**。两者的 `rawCount` 都是 0，而用户
 *     的下一步完全不同：前者该建知识库，后者该往里录入。合成一件事的现象是——第一次
 *     用这个产品的人看到"没有源"，以为自己存过的东西丢了。
 *  2. **`pending` 的判据是引用，不是文件名**。一份源可以并进已有页面，`raw/` 与 `gen/`
 *     本来就不是一一对应；按文件名主干配对的话，被并进去的那份会**永远**报待整理，
 *     而模型会一遍遍重整理同一份东西。
 *  3. **`ingestedAt` 取不到就是 `undefined`**。伪造一个时刻（比如拿当下的时间填）会让
 *     `log.md` 这个唯一的人工复核入口（design §7）从此说不出真话。
 */
import { describe, expect, it } from 'vitest';

import { wikiLayout } from '@/layout';
import { surveyWiki, type WikiSurveyFs } from '@/survey';
import { WIKI_INDEX_FILE, WIKI_LOG_FILE } from '@/types';

const WS = '/ws';
const layout = wikiLayout(WS);

const RAW = `${layout.raw}`;
const GEN = `${layout.gen}`;

interface FakeSpec {
  readonly files?: Record<string, string>;
  /** 空目录：`wiki_init` 建了目录但里面还没有文件，这个状态必须表达得出来。 */
  readonly dirs?: readonly string[];
}

interface FakeFs extends WikiSurveyFs {
  /** 读盘足迹：`initialized: false` 那条路必须一次都不碰。 */
  readonly touched: string[];
}

function fakeFs(spec: FakeSpec): FakeFs {
  const files = spec.files ?? {};
  const dirs = spec.dirs ?? [];
  const touched: string[] = [];
  const isDir = (target: string): boolean =>
    dirs.includes(target) || Object.keys(files).some((key) => key.startsWith(`${target}/`));
  return {
    touched,
    async exists(target: string): Promise<boolean> {
      return Object.prototype.hasOwnProperty.call(files, target) || isDir(target);
    },
    async readFile(target: string): Promise<string> {
      touched.push(target);
      const text = files[target];
      if (text === undefined) {
        throw new Error(`读不到 ${target}`);
      }
      return text;
    },
    async listFiles(target: string) {
      touched.push(target);
      return Object.keys(files)
        .filter((key) => key.startsWith(`${target}/`))
        .sort()
        .map((key, order) => ({
          path: key,
          bytes: (files[key] ?? '').length,
          modifiedAt: order,
        }));
    },
  };
}

describe('还没建的时候', () => {
  it('其余字段是零值，而零值不等于"没有源"——两者的下一步完全不同', async () => {
    const survey = await surveyWiki({ layout, fs: fakeFs({}) });

    expect(survey).toEqual({
      initialized: false,
      rawCount: 0,
      genCount: 0,
      hasIndex: false,
      hasLog: false,
      pending: [],
    });
  });

  it('一次盘都不读：没有 wiki/ 的时候去枚举它的子目录，答案只可能是编的', async () => {
    const fs = fakeFs({});

    await surveyWiki({ layout, fs });

    expect(fs.touched).toEqual([]);
  });

  it('已建、但一份源都没有——与上面那条的 rawCount 同为 0，initialized 不同', async () => {
    const fs = fakeFs({ dirs: [layout.root, RAW, GEN] });

    const survey = await surveyWiki({ layout, fs });

    expect(survey.initialized).toBe(true);
    expect(survey.rawCount).toBe(0);
    expect(survey.pending).toEqual([]);
    expect(fs.touched).not.toEqual([]);
  });
});

describe('数源与数页', () => {
  it('raw/ 递归数，且不挑扩展名——图片也是源（design §8）', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/one.md`]: '甲',
        [`${RAW}/nested/two.txt`]: '乙',
        [`${RAW}/nested/three.png`]: '丙',
      },
      dirs: [GEN],
    });

    expect((await surveyWiki({ layout, fs })).rawCount).toBe(3);
  });

  it('两份账本不算页面：一个刚建好的知识库不该报"已有两页"', async () => {
    const fs = fakeFs({
      files: {
        [layout.index]: '# 目录\n',
        [layout.log]: '## [2026-08-21] ingest | 甲\n',
        [`${GEN}/topic.md`]: '正文',
      },
      dirs: [RAW],
    });

    const survey = await surveyWiki({ layout, fs });

    expect(survey.genCount).toBe(1);
    expect(survey.hasIndex).toBe(true);
    expect(survey.hasLog).toBe(true);
  });

  it('子目录里那份同名的 index.md 是一页正经页面，不是账本', async () => {
    const fs = fakeFs({
      files: {
        [layout.index]: '# 目录\n',
        [`${GEN}/sub/${WIKI_INDEX_FILE}`]: '分类页',
        [`${GEN}/sub/${WIKI_LOG_FILE}`]: '一页正好叫这个名字',
      },
      dirs: [RAW],
    });

    expect((await surveyWiki({ layout, fs })).genCount).toBe(2);
  });

  it('账本在、但只有空白：算没有——一份空目录读起来与没有目录是一回事', async () => {
    const fs = fakeFs({
      files: { [layout.index]: '   \n\n', [layout.log]: '' },
      dirs: [RAW],
    });

    const survey = await surveyWiki({ layout, fs });

    expect(survey.hasIndex).toBe(false);
    expect(survey.hasLog).toBe(false);
  });
});

describe('待整理的判据是引用', () => {
  it('gen/ 里任何一处提到这份源的相对路径，它就不再待整理', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [`${RAW}/second.md`]: '乙',
        [`${GEN}/topic.md`]: '结论若干（出处：raw/first.md）',
      },
    });

    const survey = await surveyWiki({ layout, fs });

    expect(survey.pending.map((one) => one.path)).toEqual(['raw/second.md']);
  });

  it('一份源并进已有页面也算整理过了——raw 与 gen 本来就不是一一对应', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [`${RAW}/second.md`]: '乙',
        [`${GEN}/topic.md`]: '两份源合成的一页：raw/first.md 与 raw/second.md',
      },
    });

    expect((await surveyWiki({ layout, fs })).pending).toEqual([]);
  });

  it('只写了文件名、没写相对路径的不算引用：宁可多报一份，不可漏掉一份', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [`${GEN}/first.md`]: '这一页里只出现 first.md 这个名字',
      },
    });

    expect((await surveyWiki({ layout, fs })).pending.map((one) => one.path)).toEqual([
      'raw/first.md',
    ]);
  });

  it('index.md 里的引用同样算数——目录本来就是内容目录', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [layout.index]: '- [某个主题](topic.md) —— 出自 raw/first.md',
        [`${GEN}/topic.md`]: '正文',
      },
    });

    expect((await surveyWiki({ layout, fs })).pending).toEqual([]);
  });

  it('改掉源的名字：引用当场对不上，它重新成为待整理', async () => {
    const cited = { [`${GEN}/topic.md`]: '出处：raw/first.md' };
    const before = fakeFs({ files: { [`${RAW}/first.md`]: '甲', ...cited } });
    const after = fakeFs({ files: { [`${RAW}/renamed.md`]: '甲', ...cited } });

    expect((await surveyWiki({ layout, fs: before })).pending).toEqual([]);
    expect((await surveyWiki({ layout, fs: after })).pending.map((one) => one.path)).toEqual([
      'raw/renamed.md',
    ]);
  });

  it('改掉 gen 页面的名字或把它挪进子目录：引用跟着正文走，判据不动', async () => {
    const source = { [`${RAW}/first.md`]: '甲' };
    const before = fakeFs({ files: { ...source, [`${GEN}/topic.md`]: '出处：raw/first.md' } });
    const after = fakeFs({ files: { ...source, [`${GEN}/sub/other.md`]: '出处：raw/first.md' } });

    expect((await surveyWiki({ layout, fs: before })).pending).toEqual([]);
    expect((await surveyWiki({ layout, fs: after })).pending).toEqual([]);
  });
});

describe('ingestedAt 取自 log.md，取不到就没有', () => {
  it('取 ingest 那一条的日期', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [layout.log]: [
          '## [2026-08-20] ingest | 别的源',
          '',
          '来源：raw/other.md',
          '',
          '## [2026-08-21] ingest | 第一份源',
          '',
          '来源：raw/first.md',
          '',
        ].join('\n'),
      },
      dirs: [GEN],
    });

    expect((await surveyWiki({ layout, fs })).pending).toEqual([
      { path: 'raw/first.md', ingestedAt: '2026-08-21' },
    ]);
  });

  it('organize 那一条不是落进 raw/ 的时刻，不拿它顶替', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [layout.log]: '## [2026-08-22] organize | 一次整理\n\n涉及 raw/first.md\n',
      },
      dirs: [GEN],
    });

    expect((await surveyWiki({ layout, fs })).pending).toEqual([{ path: 'raw/first.md' }]);
  });

  it('日志里根本没提这份源：字段缺席，不编一个时刻出来', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [layout.log]: '## [2026-08-21] ingest | 某份源\n',
      },
      dirs: [GEN],
    });

    const survey = await surveyWiki({ layout, fs });

    expect(survey.pending).toEqual([{ path: 'raw/first.md' }]);
    expect(survey.pending[0]?.ingestedAt).toBe(undefined);
  });

  it('同一份源被记了两条时取最早的那条——ingest 说的是它落进来的时刻', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [layout.log]: [
          '## [2026-08-21] ingest | 第一次',
          '来源：raw/first.md',
          '## [2026-08-25] ingest | 又提了一次',
          '来源：raw/first.md',
          '',
        ].join('\n'),
      },
      dirs: [GEN],
    });

    expect((await surveyWiki({ layout, fs })).pending[0]?.ingestedAt).toBe('2026-08-21');
  });

  it('日志里认不出格式的那几行不会把整次勘察打死——log.md 的写者包括人', async () => {
    const fs = fakeFs({
      files: {
        [`${RAW}/first.md`]: '甲',
        [layout.log]: [
          '## [随手写的一行',
          '## [2026-08-19] 没有竖线的一条',
          // 日期位上不是日期：这一条提到了同一份源，但它不该被当成一个时刻交出去。
          '## [前几天] ingest | 一条没写日期的',
          '来源：raw/first.md',
          '## [2026-08-21] ingest | 第一份源',
          '来源：raw/first.md',
          '',
        ].join('\n'),
      },
      dirs: [GEN],
    });

    expect((await surveyWiki({ layout, fs })).pending).toEqual([
      { path: 'raw/first.md', ingestedAt: '2026-08-21' },
    ]);
  });
});
