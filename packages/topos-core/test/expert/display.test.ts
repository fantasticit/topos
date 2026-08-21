/**
 * 专家的**展示面**：给用户看的那一面（`topos-expert-market` D1 / 第 6 步）。
 *
 * 本文件钉的不是「多了几个字段」，而是**缺字段时会怎样**——这一整刀的收益全在
 * 回退上：本仓已有 8 份内置资产，一次要求全部重写等于把改动卡在文案上。因此
 * 三条判据，每条都对着一种"少写了什么"：
 *
 *  1. `displayDescription` 缺席 → **逐字回退到 `description`**，且回退在界面上
 *     无痕（不是"（未提供简介）"这种自曝的占位）。
 *  2. `profession` 缺席 → 回退到专家名（今天转录里就是这么显示的，零回归）。
 *  3. `displayName` 缺席 → 回退到职业（裁决③：本轮**不给内置专家起人名**）。
 *
 * 另一半是 `{en,zh}`：`third/` 的实物里这些字段全是双语对象，而本轮不做 i18n。
 * schema 只收 `string`，但读到对象时必须有**确定的降级**，否则第一个导入的人拿到
 * 的是 `[object Object]` —— 那是一种不报错、只在屏幕上现形的坏。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_EXPERTS_DIR } from '@/composition/assets';
import { expertDisplayOf } from '@/expert/display';
import { parseExpertConfig } from '@/expert/parse';
import { ExpertError } from '@/expert/types';

function caught(run: () => unknown): ExpertError {
  try {
    run();
  } catch (error) {
    if (error instanceof ExpertError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望抛出 ExpertError，但调用正常返回了——静默退化正是本文件要防的事');
}

/** 一份只写了今天那几样的配置：展示面一个字段都没有。 */
function bare(extra: Record<string, unknown> = {}): ReturnType<typeof parseExpertConfig> {
  return parseExpertConfig(
    JSON.stringify({
      name: 'researcher',
      description: '调研员：把一个模糊问题查清楚，交回一个带依据的结论。只读。',
      tools: ['Read', 'Grep'],
      ...extra,
    }),
    'researcher',
  );
}

describe('展示面的回退', () => {
  it('没写 displayDescription 时逐字用 description，不掺任何占位话术', () => {
    const config = bare();
    const display = expertDisplayOf(config);

    expect(display.displayDescription).toBe(config.description);
  });

  it('写了 displayDescription 就用它，而 description（模型面）一个字不变', () => {
    const config = bare({ displayDescription: '帮你把一件事查清楚' });
    const display = expertDisplayOf(config);

    expect(display.displayDescription).toBe('帮你把一件事查清楚');
    expect(display.displayDescription).not.toBe(config.description);
  });

  it('没写 profession 时回退到专家名，没写 displayName 时回退到职业', () => {
    expect(expertDisplayOf(bare())).toMatchObject({
      displayName: 'researcher',
      profession: 'researcher',
    });
    expect(expertDisplayOf(bare({ profession: '调研员' }))).toMatchObject({
      displayName: '调研员',
      profession: '调研员',
    });
    expect(expertDisplayOf(bare({ profession: '调研员', displayName: '小研' }))).toMatchObject({
      displayName: '小研',
      profession: '调研员',
    });
  });

  it('tags 与 quickPrompts 缺席时是空表，不是 undefined——卡片按长度决定画不画', () => {
    const display = expertDisplayOf(bare());

    expect(display.tags).toEqual([]);
    expect(display.quickPrompts).toEqual([]);
  });

  it('avatar 与 category 缺席时不冒充一个空串——空串会被当成"有一张空头像"', () => {
    const display = expertDisplayOf(bare());

    expect(display.avatar).toBeUndefined();
    expect(display.category).toBeUndefined();
  });
});

/**
 * **8 位内置专家一个字不改仍照常显示**（第 6 步的判据）。
 *
 * 判据落在**真实资产目录**上而不是一份手写 fixture：抄一份 fixture 只能证明
 * "回退这个函数会回退"，证明不了"仓里那 8 份此刻真的走得通"。
 */
describe('内置专家不改一个字也照常显示', () => {
  const files = readdirSync(BUILTIN_EXPERTS_DIR).filter((file) => file.endsWith('.json'));

  it('目录里确实有那 8 份，不是一个空目录让下面几条空转', () => {
    expect(files.length).toBe(8);
  });

  /**
   * **职业的唯一真相源就在这里**（裁决①）。
   *
   * 「调研员」这个词此前同时住在三处：描述第一句、界面那张 label 表、以及本轮新增的
   * `profession`。裁决是**资产里的 `profession` 说了算**——描述第一句降级成散文
   * （全仓没有一行代码从它里面切称呼），界面那张表降级成镜像（由
   * `topos-app/test/agent-identity.test.ts` 逐字咬住）。这条用例守的是真相源那一端：
   * 内置资产漏写 `profession`，回退会让卡片上显示 `fact-checker` 这样的英文标识，
   * 而那**不报错**。
   */
  it('每一份都显式写了 profession——职业的真相源是资产，不是别处那两份抄件', () => {
    const missing = files.filter((file) => {
      const raw = JSON.parse(readFileSync(path.join(BUILTIN_EXPERTS_DIR, file), 'utf8')) as Record<
        string,
        unknown
      >;
      return typeof raw.profession !== 'string' || raw.profession.trim() === '';
    });

    expect(missing).toEqual([]);
  });

  it('每一份都没写 displayDescription——回退不是理论上的，是这 8 份此刻的实际路径', () => {
    const declared = files.filter((file) => {
      const raw = JSON.parse(readFileSync(path.join(BUILTIN_EXPERTS_DIR, file), 'utf8')) as Record<
        string,
        unknown
      >;
      return raw.displayDescription !== undefined;
    });

    expect(declared).toEqual([]);
  });

  it('每一份都给得出非空的职业、人名与用户面简介，且简介逐字等于 description', () => {
    for (const file of files) {
      const name = path.basename(file, '.json');
      const config = parseExpertConfig(
        readFileSync(path.join(BUILTIN_EXPERTS_DIR, file), 'utf8'),
        name,
      );
      const display = expertDisplayOf(config);

      expect({
        name,
        profession: display.profession === '',
        displayName: display.displayName === '',
        described: display.displayDescription === config.description,
      }).toEqual({ name, profession: false, displayName: false, described: true });
    }
  });
});

/**
 * `{en,zh}` 的降级读法（裁决②）。**本轮不做 i18n**，schema 只收 `string`，
 * 但读到实物里那种双语对象时必须落到一个确定的值上。
 */
describe('双语对象的降级读法', () => {
  it('有 zh 取 zh——本仓的对话语言是中文，这条不用猜', () => {
    expect(
      expertDisplayOf(bare({ profession: { en: 'Researcher', zh: '调研员' } })).profession,
    ).toBe('调研员');
  });

  it('没有 zh 时取 en，两者都没有时取第一个非空的字符串值', () => {
    expect(expertDisplayOf(bare({ profession: { en: 'Researcher' } })).profession).toBe(
      'Researcher',
    );
    expect(expertDisplayOf(bare({ profession: { ja: '調査員' } })).profession).toBe('調査員');
  });

  it('降级后的值不含 [object Object]——那是这条裁决唯一要防的现象', () => {
    const display = expertDisplayOf(
      bare({
        displayName: { en: 'Pixel', zh: '像素君' },
        profession: { en: 'UI Designer', zh: 'UI设计师' },
        displayDescription: { en: 'I design.', zh: '我做设计。' },
        tags: [{ en: 'UI', zh: '界面' }, 'Figma'],
        quickPrompts: [{ en: 'Make a page', zh: '做一个页面' }],
      }),
    );

    const rendered = [
      display.displayName,
      display.profession,
      display.displayDescription,
      ...display.tags,
      ...display.quickPrompts,
    ].join('|');
    expect(rendered).not.toContain('[object Object]');
    expect(display.tags).toEqual(['界面', 'Figma']);
    expect(display.quickPrompts).toEqual(['做一个页面']);
  });

  it('一个取不出任何字符串的对象是写坏了，不是没写——当场拒，不静默变空', () => {
    expect(caught(() => bare({ profession: { en: '', zh: '' } })).code).toBe('expert-invalid');
    expect(caught(() => bare({ profession: { count: 3 } })).code).toBe('expert-invalid');
    expect(caught(() => bare({ tags: 'UI' })).code).toBe('expert-invalid');
    expect(caught(() => bare({ quickPrompts: [42] })).code).toBe('expert-invalid');
  });
});
