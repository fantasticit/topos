/**
 * **召唤目录的纯数据面**（`topos-expert-market` D5）。
 *
 * 这份用例守着三件事，每一件都对着一个真实的失败形态：
 *
 *  1. **展示面那七栏今天可能不在**（`summon.ts` 的注释：解析器认得但不产出）。
 *     缺席时的回退必须**在界面上无痕**——不是显示「（未提供简介）」，也不是整张卡
 *     不渲染。D1 与 D3 各写过一次同一句话。
 *  2. **分类从数据派生**。D5 原文：写死的表在第 15 个分类出现时不会报错，只会把它
 *     归到「全部」里——那正是这份用例要红的那一刻。
 *  3. **成员名单里主理人要标出来**，且那份标记只有一个真相源（三处点名的 `lead`），
 *     不是清单里再答一遍。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  UNCATEGORIZED,
  asSummonCatalog,
  avatarsByAgentOf,
  cardsInCategory,
  categoriesOf,
  memberLinesOf,
  rosterOf,
  summonBlurbOf,
  summonLinesOf,
  summonMatches,
  summonTagsOf,
  type SummonCard,
} from '@/features/launchpad/model/summon-catalog.js';

/** 后端**今天**真的吐得出的那个形状（`SummonListing`，展示面七栏一栏都没有）。 */
const TODAY = {
  experts: [
    {
      kind: 'expert',
      provider: 'expert-package',
      id: 'ui-designer',
      lead: 'UI Designer',
      description: '把一个想法画成界面。只出稿，不写实现。',
      members: [],
    },
  ],
  groups: [
    {
      kind: 'group',
      provider: '@fixture/roster',
      id: 'software-company',
      lead: 'tech-lead',
      members: ['product-manager', 'engineer'],
    },
  ],
};

function cardOf(patch: Partial<SummonCard>): SummonCard {
  return {
    kind: 'expert',
    provider: 'expert-package',
    id: 'x',
    lead: 'x-agent',
    members: [],
    ...patch,
  };
}

describe('后端今天那份最小形状', () => {
  it('两栏分开读出来，不合成一份', () => {
    const catalog = asSummonCatalog(TODAY);

    expect(catalog.experts.map((one) => one.id)).toEqual(['ui-designer']);
    expect(catalog.groups.map((one) => one.id)).toEqual(['software-company']);
  });

  it('缺 id 的那一条丢掉，其余照常读出来——一条坏数据不该带走整份目录', () => {
    const catalog = asSummonCatalog({
      experts: [{ kind: 'expert', lead: 'a' }, ...TODAY.experts],
      groups: [],
    });

    expect(catalog.experts.map((one) => one.id)).toEqual(['ui-designer']);
  });

  it('缺 members 的那一条读成空表，而不是丢掉它', () => {
    const catalog = asSummonCatalog({
      experts: [{ provider: 'expert-package', id: 'bare' }],
      groups: [],
    });

    expect(catalog.experts[0]?.members).toEqual([]);
  });

  /**
   * **「试试这样问我」在 `teams` 那一栏里也到得了卡片上。**
   *
   * 这一栏此前只有专家那一路给得出（宿主对 `TEAM.md` 的团恒发空表），于是
   * 「团队卡上永远没有开场白」看起来像是界面的决定。宿主那一侧接上之后，
   * 这条钉的是**本层对两栏一视同仁**——`bucketOf` 换成只给 `experts` 读这一栏时，
   * 这一条当场红，而界面上只是那一节不画，没有任何一处会报错。
   */
  it('teams 那一栏里的 quickPrompts 照样读得到卡片上', () => {
    const catalog = asSummonCatalog({
      experts: [],
      groups: [
        {
          kind: 'group',
          provider: '@fixture/roster',
          id: 'guided',
          lead: 'planner',
          members: [],
          quickPrompts: ['帮我评审这次变更', '看看有没有阻断项'],
        },
      ],
    });

    expect(catalog.groups[0]?.quickPrompts).toEqual(['帮我评审这次变更', '看看有没有阻断项']);
  });

  it('`kind` 以外层那一栏为准——数据自己声明的形状不算', () => {
    const catalog = asSummonCatalog({
      experts: [],
      groups: [{ provider: 'expert-package', id: 'mislabeled', kind: 'expert' }],
    });

    expect(catalog.groups[0]?.kind).toBe('group');
  });

  it('缺召唤来源的条目召唤不了，整张不画', () => {
    const catalog = asSummonCatalog({ experts: [{ id: 'orphan', lead: 'orphan' }], groups: [] });

    expect(catalog.experts).toEqual([]);
  });
});

/**
 * **大字＝ `displayName`，缺席退到源里的 `name`（＝包 id）。**
 *
 * 用户的原话：「界面上应该展示 `displayName`、`displayDescription` 中的 zh，没有这个
 * 字段再降级展示：`name`、`description`」。**退的是 `name` 不是 `agentName`**——
 * `SummonListing.id` 才是 `expert.json` 里那个 `name`，`lead` 是主 agent 名，两者
 * 在 `data-analysis` 这样的包里根本不是同一个词。
 */
describe('展示面缺席时的回退', () => {
  it('没有 displayName 时大字退到源里的 name（＝包 id），不是主 agent 名', () => {
    expect(summonLinesOf(cardOf({ id: 'data-analysis', lead: 'data-analysis-expert' })).title).toBe(
      'data-analysis',
    );
  });

  it('有 displayName 时它压过包 id', () => {
    expect(summonLinesOf(cardOf({ id: 'ui-designer', displayName: '像素君' })).title).toBe(
      '像素君',
    );
  });

  it('职业摆小字；没写职业时小字是空串——界面据此整行不摆', () => {
    expect(
      summonLinesOf(cardOf({ displayName: '像素君', profession: '界面设计师' })).subtitle,
    ).toBe('界面设计师');
    expect(summonLinesOf(cardOf({ id: 'data-analyst', lead: 'data-analyst' })).subtitle).toBe('');
  });

  /**
   * 用户截图里的那个形态：卡片上摆着 `data-analyst data-analyst`——同一个标识一大一小
   * 印了两遍。用户读不出那是「另一栏也叫这个名字」，只会当成一次渲染事故。
   */
  it('小字与大字逐字相同时不摆小字——同一个词印两遍是渲染事故', () => {
    expect(summonLinesOf(cardOf({ displayName: '软件公司', profession: '软件公司' }))).toEqual({
      title: '软件公司',
      subtitle: '',
    });
  });

  it('成员那一行同一条：人名退到 agent 名，职业与人名相同就不摆第二行', () => {
    expect(memberLinesOf({ id: 'data-analyst', lead: false })).toEqual({
      title: 'data-analyst',
      subtitle: '',
    });
    expect(
      memberLinesOf({ id: 'tech-lead', displayName: '晓航', profession: '技术负责人', lead: true }),
    ).toEqual({ title: '晓航', subtitle: '技术负责人' });
  });

  it('一句话介绍退到模型面那一份（`description`），不是「未提供简介」', () => {
    expect(summonBlurbOf(cardOf({ description: '只出稿，不写实现。' }))).toBe('只出稿，不写实现。');
  });

  it('`displayDescription` 在场时压过模型面那一份——两者写法要求相反（D1）', () => {
    expect(
      summonBlurbOf(
        cardOf({ description: '只读，不改动任何文件。', displayDescription: '帮你画界面' }),
      ),
    ).toBe('帮你画界面');
  });

  it('tag 最多摆三个——卡片上放不下第四个', () => {
    expect(summonTagsOf(cardOf({ tags: ['设计', '前端', '原型', '走查'] }))).toEqual([
      '设计',
      '前端',
      '原型',
    ]);
  });
});

describe('分类从数据派生', () => {
  it('第 15 个分类自成一档，不被归进兜底档', () => {
    const cards = Array.from({ length: 15 }, (_, index) =>
      cardOf({ id: `e${index}`, category: `c${index}` }),
    );

    const ids = categoriesOf(cards).map((one) => one.id);

    expect(ids).toContain('c14');
    expect(ids).not.toContain(UNCATEGORIZED);
  });

  it('没有分类的卡落一个兜底档，且兜底档排在最后', () => {
    const ids = categoriesOf([cardOf({ id: 'a', category: '设计' }), cardOf({ id: 'b' })]).map(
      (one) => one.id,
    );

    expect(ids).toEqual(['设计', UNCATEGORIZED]);
  });

  it('一个分类只出现一次，且数得出它有几张卡', () => {
    const counts = categoriesOf([
      cardOf({ id: 'a', category: '设计' }),
      cardOf({ id: 'b', category: '设计' }),
    ]);

    expect(counts).toEqual([{ id: '设计', count: 2 }]);
  });

  it('按分类取卡时，兜底档取的是「没有分类的那些」', () => {
    const withCategory = cardOf({ id: 'a', category: '设计' });
    const without = cardOf({ id: 'b' });

    expect(cardsInCategory([withCategory, without], UNCATEGORIZED).map((one) => one.id)).toEqual([
      'b',
    ]);
    expect(cardsInCategory([withCategory, without], '设计').map((one) => one.id)).toEqual(['a']);
  });
});

describe('团队成员名单', () => {
  it('主理人排在最前并被标出来——名单上分不出谁是主理人的话，那份名单只是一串名字', () => {
    const roster = rosterOf(
      cardOf({ kind: 'group', lead: 'tech-lead', members: ['engineer', 'tech-lead'] }),
    );

    expect(roster.map((one) => one.id)).toEqual(['tech-lead', 'engineer']);
    expect(roster.map((one) => one.lead)).toEqual([true, false]);
  });

  it('成员的人名与职业从清单里取；清单没提的那一位仍在名单上，只是少两栏', () => {
    const roster = rosterOf(
      cardOf({
        kind: 'group',
        provider: '@fixture/roster',
        lead: 'tech-lead',
        members: ['tech-lead', 'engineer'],
        people: { 'tech-lead': { displayName: '晓航', profession: '技术负责人' } },
      }),
    );

    expect(roster[0]).toMatchObject({
      id: 'tech-lead',
      displayName: '晓航',
      profession: '技术负责人',
    });
    expect(roster[1]).toMatchObject({ id: 'engineer' });
    expect(roster[1]?.displayName).toBeUndefined();
  });

  it('成员写成对象那一路（后端把人名职业塞进 members）读得出同样的名单', () => {
    const catalog = asSummonCatalog({
      experts: [],
      groups: [
        {
          kind: 'group',
          provider: '@fixture/roster',
          id: 't',
          lead: 'tech-lead',
          members: [
            { id: 'tech-lead', name: '晓航', profession: '技术负责人' },
            { id: 'engineer' },
          ],
        },
      ],
    });
    const roster = rosterOf(catalog.groups[0] as SummonCard);

    expect(roster.map((one) => one.id)).toEqual(['tech-lead', 'engineer']);
    expect(roster[0]?.profession).toBe('技术负责人');
  });

  it('成员对象里的运行环境经过宽解析后仍能到达任务输入框', () => {
    const catalog = asSummonCatalog({
      experts: [],
      groups: [
        {
          provider: '@fixture/roster',
          id: 't',
          lead: 'lead',
          members: [
            { id: 'lead', role: 'leader', execution: { kind: 'topos' } },
            {
              id: 'developer',
              expert: 'slide-developer',
              role: 'member',
              execution: { kind: 'local-cli', provider: 'claude' },
            },
          ],
        },
      ],
    });

    const developer = rosterOf(catalog.groups[0] as SummonCard)[1];
    expect(developer?.expert).toBe('slide-developer');
    expect(developer?.execution).toEqual({
      kind: 'local-cli',
      provider: 'claude',
    });
  });

  it('主理人不在成员表里时也要出现在名单上——他是被召唤之后说话的那一位', () => {
    const roster = rosterOf(cardOf({ kind: 'group', lead: 'tech-lead', members: ['engineer'] }));

    expect(roster.map((one) => one.id)).toEqual(['tech-lead', 'engineer']);
  });

  /**
   * 宿主那侧已经按「三处点名」算出了谁是主理人（`SummonMemberListing.role`）。界面
   * 再拿 `lead` 比对一次就是第二处判定，而两份说法不一致时没有任何一处会报错——
   * 这一条把「以宿主那份为准」钉死：`lead` 与 `role` 故意指向不同的人。
   */
  it('宿主给了 role 就以它为准，不拿 lead 再判一次', () => {
    const catalog = asSummonCatalog({
      experts: [],
      groups: [
        {
          kind: 'group',
          provider: '@fixture/roster',
          id: 't',
          lead: 'engineer',
          members: [
            { id: 'engineer', role: 'member' },
            { id: 'tech-lead', role: 'leader' },
          ],
        },
      ],
    });

    const roster = rosterOf(catalog.groups[0] as SummonCard);

    expect(roster.filter((one) => one.lead).map((one) => one.id)).toEqual(['tech-lead']);
  });
});

describe('搜索', () => {
  it('职业、人名、一句话都搜得到——只搜标识的话，用户得先知道标识才找得到', () => {
    const card = cardOf({ id: 'ui-designer', profession: '界面设计师', description: '画原型' });

    expect(summonMatches(card, '界面')).toBe(true);
    expect(summonMatches(card, '原型')).toBe(true);
    expect(summonMatches(card, 'ui-')).toBe(true);
    expect(summonMatches(card, '数据库')).toBe(false);
  });
});

/**
 * **运行期那三处按 agent 名查头像，表由这里派生。**
 *
 * 转录里的子代理行、团队成员行、活动面板的行手里只有一个专家名（事件带来的），
 * 既没有包 id 也没有相对路径。这张表是那三处唯一的落点，两条性质各守一半：
 *
 *  1. **团队成员按名单上的名字进表**；
 *  2. **单专家包也要进表**——它的名册是空的（一位专家没有成员），头像挂在包级那一栏、
 *     而它被派出去时用的名字是 `lead`。少了这一条，随仓那 18 个单专家一个都没有脸，
 *     而团队那一半照绿。
 */
describe('agent 名 → 头像', () => {
  it('团队成员与单专家都进得了表，且带着自己那个包的 id', () => {
    const catalog = asSummonCatalog({
      experts: [
        {
          provider: 'expert-package',
          id: 'ui-designer',
          lead: 'ui-designer',
          avatar: 'avatars/expert.png',
        },
      ],
      groups: [
        {
          kind: 'group',
          provider: '@fixture/roster',
          id: 'research',
          lead: 'chief',
          avatar: 'avatars/team.png',
          members: [
            { id: 'chief', role: 'leader', avatar: 'avatars/chief.png' },
            { id: 'writer', role: 'member', avatar: 'avatars/writer.png' },
            { id: 'nameless', role: 'member' },
          ],
        },
      ],
    });

    const table = avatarsByAgentOf(catalog);

    expect(table.get('ui-designer')).toEqual({ id: 'ui-designer', path: 'avatars/expert.png' });
    expect(table.get('chief')).toEqual({ id: 'research', path: 'avatars/chief.png' });
    expect(table.get('writer')).toEqual({ id: 'research', path: 'avatars/writer.png' });
    // 没声明头像的那一位**不进表**——界面据此退到兜底图标。
    expect(table.has('nameless')).toBe(false);
  });

  it('没有任何头像时是一张空表，不是一堆猜出来的路径', () => {
    const catalog = asSummonCatalog({
      experts: [{ id: 'plain', lead: 'plain' }],
      groups: [],
    });

    expect(avatarsByAgentOf(catalog).size).toBe(0);
  });
});

/**
 * **召唤引用的声明只有一份，界面这一侧一处转出都不留。**
 *
 * 这一节最早是变异检验补出来的：把 `src/summon-catalog.ts` 里那两行转出换回"照抄一份
 * 同形状的声明"，本包 105 条召唤相关的用例与 `tsc --noEmit` **一条都不红**——结构类型
 * 下抄一份仍然处处可换，编译器永远不会提醒。而它一旦漂开，「宿主认得动的 kind」与
 * 「界面召唤得动的 kind」就成了两个答案，中间没有任何一处会报错。
 *
 * 因此判据落在**源码**这一层，那是这条性质唯一有区分力的层。
 *
 * ## 转出已经拆了，因此这三条守的不再是同一件事
 *
 * `summon-catalog.ts` 从前把这两个名字原样转出，界面十六处消费点都从它那儿引。**再导出
 * 站正是副本最容易复发的地方**：一个转出站与一份照抄的声明在所有消费点看来完全同形，
 * 退化的那一刻既没有编译错误也没有运行现象。拆掉之后这一节是三条：
 *
 *  1. **整棵 `src/` 里没有第二份声明**——第四份副本落在同包别的文件里时（这个包两百多个
 *     源文件），后果与转出站自己退化完全一样。
 *  2. **凡是引这两个名字的，引的都是 `@topos/core/protocol`**——它接替了从前那条只读
 *     `summon-catalog.ts` 的「来源不许是裸包名」（裸包名带着 `node:*`，界面拒收），
 *     并且顺带钉住了转出站不许复活：站一旦回来，它的消费点会引到 `./summon-catalog.js`
 *     上，这一条当场点名那些文件。
 *  3. **这道闸真的扫到了文件**。前两条都是"没有命中即绿"，`SRC_ROOT` 一旦漂掉（改目录
 *     布局、挪测试文件）它们双双恒绿，而恒绿的用例比没有用例更坏。
 *
 * 扫整棵树的形态本仓已有成熟样板（`topos-cli` 的 `test/package/layer-boundaries.test.ts`，
 * 以及那几份领域无关跳闸用例）。
 *
 * **判据要求名字后面直接跟着 `=` / `{` / `<` / `extends`**，也就是真的在**声明**它：
 * 光认 `type SummonRef` 会把 `import type { … }` 里的内联写法一并判成副本，于是这一条
 * 会在每个消费点身上恒红——那种用例只会被人删掉。反过来，漏掉 `extends` 的那一版
 * （本轮之前就是）让 `interface SummonRef extends Foo {` 这种副本整个走了过去。
 */
describe('召唤引用的声明只有一份', () => {
  it('整棵 src/ 里没有第二份 SummonRef / SummonKind 声明', async () => {
    expect(await srcFilesMatching(SUMMON_DECLARATION)).toEqual([]);
  });

  it('整棵 src/ 里引这两个名字都引协议层，没有第二个来源', async () => {
    expect(await summonImportSources()).toEqual(['@topos/core/protocol']);
  });

  it('这道闸真的扫到了 src/——扫空的那一版上面两条会双双恒绿', async () => {
    expect(await scannedSrcFiles()).toContain('features/launchpad/model/summon-catalog.ts');
  });
});

/** 真正在声明这两个名字的那种写法；内联类型导入不算。 */
const SUMMON_DECLARATION = /\b(?:interface|type)\s+Summon(?:Ref|Kind)\b\s*(?:extends\b|[=<{])/;

/** 引这两个名字的那种写法，捕获它的来源。 */
const SUMMON_IMPORT =
  /import\s+(?:type\s+)?\{[^}]*\bSummon(?:Ref|Kind)\b[^}]*\}\s+from\s+'([^']+)'/g;

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../src');

async function typeScriptFilesUnder(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return typeScriptFilesUnder(full);
      }
      return /\.tsx?$/.test(entry.name) ? [full] : [];
    }),
  );
  return nested.flat();
}

async function scannedSrcFiles(): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  return files.map((one) => path.relative(SRC_ROOT, one).split(path.sep).join('/'));
}

/** 交回**文件名**而不是一个布尔：红的时候要一眼看得出第四份副本落在哪儿。 */
async function srcFilesMatching(pattern: RegExp): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  const hits = await Promise.all(
    files.map(async (file) =>
      pattern.test(await readFile(file, 'utf8')) ? [path.relative(SRC_ROOT, file)] : [],
    ),
  );
  return hits.flat();
}

/** 整棵 `src/` 里这两个名字的来源去重。**空表也是失败**：那说明一处都没扫到。 */
async function summonImportSources(): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  const sources = await Promise.all(
    files.map(async (file) =>
      [...(await readFile(file, 'utf8')).matchAll(SUMMON_IMPORT)].map((one) => one[1] as string),
    ),
  );
  return [...new Set(sources.flat())].sort();
}
