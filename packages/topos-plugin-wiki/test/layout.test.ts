/**
 * **三层的落点，以及那份会落进用户工作区的缺省约定。**
 *
 * 两组判据，各守一件不会自己报错的事：
 *
 *  1. **路径由常量算出来，不是散在各处的字面量**。`design.md` §2 那张三层图是提示词节
 *     要教给模型的东西；布局这一侧若与常量分叉，现象是模型按提示词去找一个工具从来
 *     没建过的目录——而两边各自都跑得好好的。
 *  2. **`DEFAULT_SCHEMA` 说得出三层那几个名字**——它与布局分叉的话，用户读到的约定
 *     就是假的，而两边各自都跑得好好的。
 *
 * **领域词与 `FOREIGN_MARKS` 那两条判据不在这里**，在 `test/domain-neutral.test.ts`
 * ——那是本包的跳闸用例，也是 `AGENTS.md` 那张「五个面、六份用例」表上登记的那一份。
 * 这里曾经也有一份，两份词表**当场就分叉了**（这边少了四个词，是更弱的那个子集），
 * 于是删掉这边、只留那边。判据有两个来源，弱的那个迟早先绿。
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_SCHEMA, wikiLayout } from '@/layout';
import {
  WIKI_DIR,
  WIKI_GEN_DIR,
  WIKI_INDEX_FILE,
  WIKI_LOG_FILE,
  WIKI_RAW_DIR,
  WIKI_SCHEMA_FILE,
  WikiError,
} from '@/types';

/**
 * 与 core 的 `test/prompt/builtin-sections.test.ts` / `test/composition/*` 以及
 * `plugin-skill/test/builtin-skills.test.ts` 同一张表。命中即说明这份缺省约定
 * 已经在预设用户在做什么。
 */

/**
 * 从 `topos-experts/test/builtin-packages.test.ts` 逐条搬来，一个字没改。
 * 搬的理由与那边一致：**别人的品牌不许盖在用户拿到的东西上**，而这份正文正是
 * 会落进用户工作区、跟着 git 一起流出去的东西。
 */

describe('三层布局', () => {
  it('六个落点全部从沙箱根与目录常量算出来', () => {
    const layout = wikiLayout('/ws');

    expect(layout).toEqual({
      workspaceRoot: '/ws',
      root: `/ws/${WIKI_DIR}`,
      raw: `/ws/${WIKI_DIR}/${WIKI_RAW_DIR}`,
      gen: `/ws/${WIKI_DIR}/${WIKI_GEN_DIR}`,
      schema: `/ws/${WIKI_DIR}/${WIKI_SCHEMA_FILE}`,
      index: `/ws/${WIKI_DIR}/${WIKI_GEN_DIR}/${WIKI_INDEX_FILE}`,
      log: `/ws/${WIKI_DIR}/${WIKI_GEN_DIR}/${WIKI_LOG_FILE}`,
    });
  });

  it('两份账本落在 gen/ 里，不在 wiki/ 根上——它们是模型独占那一层的东西', () => {
    const layout = wikiLayout('/ws');

    expect(layout.index.startsWith(`${layout.gen}/`)).toBe(true);
    expect(layout.log.startsWith(`${layout.gen}/`)).toBe(true);
    expect(layout.schema.startsWith(`${layout.gen}/`)).toBe(false);
  });

  it('根带尾部分隔符不会拼出双斜杠——那种路径两个字符串比不相等，而它们指同一个文件', () => {
    expect(wikiLayout('/ws///')).toEqual(wikiLayout('/ws'));
  });

  it('文件系统根也拼得对', () => {
    expect(wikiLayout('/').root).toBe(`/${WIKI_DIR}`);
  });

  it('Windows 盘符根用反斜杠，不混进正斜杠', () => {
    const layout = wikiLayout('C:\\ws');

    expect(layout.root).toBe(`C:\\ws\\${WIKI_DIR}`);
    expect(layout.index).toBe(`C:\\ws\\${WIKI_DIR}\\${WIKI_GEN_DIR}\\${WIKI_INDEX_FILE}`);
  });

  it('UNC 根同样按反斜杠拼', () => {
    expect(wikiLayout('\\\\host\\share').root).toBe(`\\\\host\\share\\${WIKI_DIR}`);
  });

  it.each([[''], ['   '], ['wiki'], ['./ws'], ['../ws']])(
    '非绝对路径的根被拒：%j —— 它会让此后每一次读写按进程当前目录解析',
    (bad) => {
      expect(() => wikiLayout(bad)).toThrowError(WikiError);
      try {
        wikiLayout(bad);
      } catch (error) {
        expect((error as WikiError).code).toBe('invalid-input');
      }
    },
  );
});

describe('缺省的 SCHEMA.md', () => {
  it('说得出三层里那几个由常量定死的名字——它与布局分叉了，用户读到的约定就是假的', () => {
    expect(DEFAULT_SCHEMA).toContain(`${WIKI_RAW_DIR}/`);
    expect(DEFAULT_SCHEMA).toContain(`${WIKI_GEN_DIR}/`);
    expect(DEFAULT_SCHEMA).toContain(`${WIKI_GEN_DIR}/${WIKI_INDEX_FILE}`);
    expect(DEFAULT_SCHEMA).toContain(`${WIKI_GEN_DIR}/${WIKI_LOG_FILE}`);
  });

  it('是一份可直接落盘的 markdown：有标题、有分节、以换行收尾', () => {
    expect(DEFAULT_SCHEMA.startsWith('# ')).toBe(true);
    expect(DEFAULT_SCHEMA.endsWith('\n')).toBe(true);
    expect(DEFAULT_SCHEMA.split('\n').filter((line) => line.startsWith('## ')).length).toBe(4);
  });

  it('不含 CRLF——一份混着两种换行的文件在用户的 diff 里整份都是改动', () => {
    expect(DEFAULT_SCHEMA.includes('\r')).toBe(false);
  });
});
