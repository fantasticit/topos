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
