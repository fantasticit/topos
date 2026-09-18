/**
 * **一份主题能不能收，只有一个答案。**
 *
 * 判定住在 `check.ts`（结构转手给 `schema.ts`、颜色转手给 `color.ts`），而它有两个
 * 调用方：模型那条路（`checkThemeDraft`）与桌面客户端那条 RPC（宿主的
 * `storedSkinOf`）。两条路各判各的后果本仓已经吃过：同一份坏输入在一条路上被点名
 * 拒绝、在另一条路上保存成功且坏键静默消失——**而两条路都不会红**。
 *
 * 所以这份用例守的不是某一句文案，是**「同一份输入，两条路同一个答案」**这条不变量。
 * 文案会改，判定不该分叉。
 */
import { describe, expect, it } from 'vitest';

import { checkThemeDraft, skinDraftProblem } from '@/check.js';
import type { StoredSkin } from '@/store.js';

const GOOD = {
  schemaVersion: 1,
  id: 'ocean-night',
  name: '深海',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

/**
 * 每一行都是**实测过会从宿主那条 RPC 静默溜过去**的输入，外加它必须被点到的那个名字。
 * 只断言「点到了哪一项」，不钉整句：笼统的一句「非法」正是这道闸要消灭的东西。
 */
const REFUSED = [
  {
    what: '闭集外的色板通道',
    input: { ...GOOD, colors: { ...GOOD.colors, panelAlt: '#123456' } },
    named: 'panelAlt',
  },
  {
    what: '拼错一个字母的可选通道',
    input: { ...GOOD, colors: { ...GOOD.colors, accentalt: '#123456' } },
    named: 'accentalt',
  },
  {
    what: '构图里不认得的那一项',
    input: { ...GOOD, heroComposition: { focusZ: 0.5 } },
    named: 'focusZ',
  },
  {
    what: '色调表上不认得的那一档',
    input: { ...GOOD, tones: { bogus: '#AABBCC' } },
    named: 'bogus',
  },
  { what: '带透明度的色调', input: { ...GOOD, tones: { blue: '#01020380' } }, named: 'tones.blue' },
  {
    what: '看不清的正文',
    input: {
      ...GOOD,
      appearance: 'light',
      colors: { ...GOOD.colors, surface: '#FFFFFF', text: '#F8F8F8' },
    },
    named: '4.5',
  },
] as const;

describe('同一份判定服务两条路', () => {
  it('齐备的一份两条路都放行', () => {
    expect(skinDraftProblem(GOOD)).toBeUndefined();
    expect(checkThemeDraft(GOOD).ok).toBe(true);
  });

  for (const row of REFUSED) {
    it(`${row.what}：被拒并点名，且两条路点的是同一句`, () => {
      const problem = skinDraftProblem(row.input);
      const draft = checkThemeDraft(row.input);

      expect(problem).toContain(row.named);
      expect(draft.ok).toBe(false);
      // 同一句，不是「都拒了就行」——两句话不同就意味着判定又分成了两份。
      expect(draft.ok ? undefined : draft.problem).toBe(problem);
    });
  }
});

describe('壁纸那一条**不**在共用判定里', () => {
  /*
   * **这是两条路唯一允许不一样的地方，而且必须不一样。**
   *
   * 模型不许塞 data URL：那几 MB 的 base64 会原样进会话日志。而桌面客户端那条 RPC
   * 送的正是一段 data URL——用户传的图由 webview 读成 base64，除此之外它没有别的
   * 形态可送（webview 读不了磁盘上的图）。共用一条 `hero` 判定，等于让界面上「上传
   * 一张壁纸」这件事百分之百失败。
   */
  it('共用判定不看 hero，所以一段 data URL 在它这里不是问题', () => {
    expect(skinDraftProblem({ ...GOOD, hero: 'data:image/png;base64,AAAA' })).toBeUndefined();
  });

  it('模型那条路照旧拒 data URL', () => {
    const draft = checkThemeDraft({ ...GOOD, hero: 'data:image/png;base64,AAAA' });

    expect(draft.ok).toBe(false);
    expect(draft.ok ? '' : draft.problem).toContain('data URL');
  });
});

/**
 * **门槛拦的是「一套新色板进来」，不是「这份主题此刻长什么样」。**
 *
 * 读盘那条路刻意没有对比度门槛，为的是不让盘上的老主题从选择器里凭空消失。于是盘上
 * 可以合法地躺着一份过不了门槛的主题（用户手拷一份第三方主题进去就是一条现成的路），
 * 而它一旦列得出来却存不回去，界面那条「列出来 → 改两笔 → 存回去」就断了——断掉的
 * 不止这套主题：推送外观是先存主题、后存字号明暗，前一条抛了后一条根本不发。
 *
 * 所以判定收一个**取盘上那一份的办法**，逐位相同就放行。下面这几条钉的是这道豁免
 * **只**开在那一个口子上，别的一律照拦。
 */
describe('把盘上已有的那份原样搬回去', () => {
  const DIM = {
    ...GOOD,
    appearance: 'light',
    colors: { ...GOOD.colors, surface: '#FFFFFF', text: '#F8F8F8' },
  };
  const onDisk = DIM as unknown as StoredSkin;

  it('没有盘上那一份时照旧拒——这是门槛的本职', () => {
    expect(skinDraftProblem(DIM)).toContain('4.5');
    expect(skinDraftProblem(DIM, () => undefined)).toContain('4.5');
  });

  it('逐位相同的那一份放行', () => {
    expect(skinDraftProblem(DIM, () => onDisk)).toBeUndefined();
  });

  it('色板动了一格就不再是同一份，照旧拒', () => {
    const edited = { ...DIM, colors: { ...DIM.colors, text: '#FAFAFA' } };

    expect(skinDraftProblem(edited, () => onDisk)).toContain('4.5');
  });

  /*
   * **加一个合法的第二强调色，不算「色板变了」。**
   *
   * 门槛只读 `surface` 与 `text`，`accentAlt` 对它没有任何输入。此前这里连可选通道一起
   * 逐位比，于是给一份盘上的低对比度主题加一个完全合法的 `accentAlt` 会被拒，
   * 而报出来的是「对比度只有 1.1:1」——一句与用户刚做的事毫无关系的话。
   *
   * 这条用例就是为杀死那个形状加的：把可选通道放回比较表里，它必红。
   */
  /*
   * **门槛读不到的通道，改了都不算「色板变了」。**
   *
   * `accent` / `secondary` 与 `accentAlt` 一样，对这道门槛一个字都不贡献——它只看
   * `surface` 与 `text`。此前这张比较表是必填四色，于是同一个错位形状（做了件与
   * 可读性无关的事、收到一句讲对比度的话）在 `accent` 与 `secondary` 上仍然成立，
   * 只有 `accentAlt` 被修掉了。这两条用例把判据钉在门槛真正的输入上。
   */
  it.each([
    ['accent', '#2D6CDF'],
    ['secondary', '#8A7FB5'],
  ])('改一格门槛读不到的 %s 仍然放行', (channel, value) => {
    const draft = { ...DIM, colors: { ...DIM.colors, [channel]: value } };

    expect(skinDraftProblem(draft, () => onDisk)).toBeUndefined();
  });

  it('加一个合法的第二强调色仍然放行——门槛读不到它', () => {
    const draft = { ...DIM, colors: { ...DIM.colors, accentAlt: '#7A86D8' } };

    expect(skinDraftProblem(draft, () => onDisk)).toBeUndefined();
  });

  /*
   * 底色是按明暗派生的，同一份色板换一档明暗算出来是另一个数。**这只在面板半透明时
   * 成立**，所以这条用例用的是半透明的那一份：不透明时合成恒等、兜底色不参与，两档
   * 逐位相同（`#FFFFFF` / `#F8F8F8` 两档都是 1.06:1），拿它来验这条会「断言对、
   * 理由错」——门槛被短路是因为 `unchangedFrom` 返回 true，不是因为数变了。只比色板的话，
   * 「把亮档那份改声明成暗档」会被当成没变过而放行，那确实是一套没人审过的新组合。
   */
  const FROSTED_DIM = {
    ...GOOD,
    appearance: 'light',
    colors: { ...GOOD.colors, surface: '#FFFFFF80', text: '#9A9A9A' },
  };
  const frostedOnDisk = FROSTED_DIM as unknown as StoredSkin;

  it('色板没动但明暗换了一档，照旧拒——半透明时那真是另一个数', () => {
    // 先钉住前提：这一份在原档下确实是放行的，否则下面那条拒绝证明不了是明暗造成的。
    expect(skinDraftProblem(FROSTED_DIM, () => frostedOnDisk)).toBeUndefined();

    expect(skinDraftProblem({ ...FROSTED_DIM, appearance: 'dark' }, () => frostedOnDisk)).toContain(
      '4.5',
    );
  });

  /*
   * **豁免只免对比度那一条。** 放宽成「原样搬回去就整份不判」的话，盘上那份主题会变成
   * 一张通行证：带着它的 id 与色板，别的字段可以随便写。
   */
  it('色板逐位相同，别的字段写坏了照旧被点名', () => {
    const problem = skinDraftProblem({ ...DIM, tones: { blue: '#01020380' } }, () => onDisk);

    expect(problem).toContain('tones.blue');
  });

  it('模型那条路不认识盘，它照旧只看这一份草稿', () => {
    expect(checkThemeDraft(DIM).ok).toBe(false);
  });
});
