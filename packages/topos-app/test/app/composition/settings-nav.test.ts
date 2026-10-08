/**
 * **设置弹窗左侧是分组导航，不是一条九项的长清单。**
 *
 * 此前只有「数据与安全」一处组标题，上面那七项挤在一起，其中「已归档任务」根本不是
 * 一项设置——它是**内容**，被混在偏好项里。判据全部落在结构上（分组的键、某一格在
 * 哪个组里、组之间的相对顺序），一条都不落在中文标题上：改一个字不该让用例变红。
 */
import { describe, expect, it } from 'vitest';

import {
  PANE_TITLES,
  SETTINGS_NAV,
  settingsNavOf,
  type PlatformSettingsPane,
} from '@/app/composition/settings-nav.js';

function groupIdOf(pane: PlatformSettingsPane): string | undefined {
  return SETTINGS_NAV.find((group) => group.panes.includes(pane))?.id;
}

describe('设置弹窗的分组表', () => {
  it('每一格都恰好落在一个分组里——漏掉的那一格会从导航上凭空消失', () => {
    const placed = SETTINGS_NAV.flatMap((group) => [...group.panes]);

    expect([...placed].sort()).toEqual(Object.keys(PANE_TITLES).sort());
    expect(new Set(placed).size).toBe(placed.length);
  });

  it('「已归档任务」自成一组，不与偏好项同组', () => {
    expect(groupIdOf('archived')).toBe('archived');
    expect(SETTINGS_NAV.find((group) => group.id === 'archived')?.panes).toEqual(['archived']);
    expect(groupIdOf('archived')).not.toBe(groupIdOf('user'));
    expect(groupIdOf('archived')).not.toBe(groupIdOf('shortcuts'));
  });

  it('偏好项同组、模型类同组、治理与自检留在数据与安全', () => {
    expect(groupIdOf('user')).toBe('preferences');
    expect(groupIdOf('shortcuts')).toBe('preferences');
    expect(groupIdOf('model')).toBe('model');
    // 模型与能力组里平台只剩模型一格；其余由插件经 pane 放置进来（design §23.11）。
    expect(SETTINGS_NAV.find((group) => group.id === 'model')?.panes).toEqual(['model']);
    expect(groupIdOf('profile')).toBe('data-security');
    expect(groupIdOf('security')).toBe('data-security');
    expect(groupIdOf('diagnostics')).toBe('data-security');
  });

  it('Agent 对话是工作方式里的第一项，不与通用偏好混在同一组', () => {
    expect(SETTINGS_NAV[0]).toMatchObject({
      id: 'work-mode',
      panes: ['agent-conversation'],
    });
    expect(SETTINGS_NAV.flatMap((group) => [...group.panes])[0]).toBe('agent-conversation');
    expect(groupIdOf('agent-conversation')).not.toBe(groupIdOf('user'));
  });

  it('分组顺序固定，「已归档」整组排在最后', () => {
    /*
     * **「已归档」放最后**：五组里只有它是"平时不去、要找东西才去"的一组，夹在中间
     * 会把「模型与能力」与「数据与安全」这两组配置项劈开。
     */
    expect(SETTINGS_NAV.map((group) => group.id)).toEqual([
      'work-mode',
      'preferences',
      'model',
      'data-security',
      'archived',
    ]);
    expect(SETTINGS_NAV.at(-1)?.id).toBe('archived');
    expect(SETTINGS_NAV.flatMap((group) => [...group.panes]).at(-1)).toBe('archived');
    // 配置项那几组里，诊断仍然是最后一格：出了问题才来的地方，不该排在常用项前面。
    expect(SETTINGS_NAV.find((group) => group.id === 'data-security')?.panes.at(-1)).toBe(
      'diagnostics',
    );
  });

  it('每个分组都有自己的标题，且互不相同', () => {
    const titles = SETTINGS_NAV.map((group) => group.title);

    expect(titles.every((title) => title.trim().length > 0)).toBe(true);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe('端口缺席时的分组', () => {
  it('那一格不摆；整组空了连组标题一起收起来', () => {
    expect(settingsNavOf(['user', 'shortcuts']).map((group) => group.id)).toEqual(['preferences']);
  });

  it('只剩零星几格时，剩下的那些照样各归各组', () => {
    expect(
      settingsNavOf(['shortcuts', 'security']).map((group) => [
        group.id,
        group.items.map((item) => item.key),
      ]),
    ).toEqual([
      ['preferences', ['shortcuts']],
      ['data-security', ['security']],
    ]);
  });

  it('顺序只由分组表说了算，可用集合自己的顺序不作数', () => {
    expect(
      settingsNavOf(['archived', 'diagnostics', 'user']).flatMap((group) =>
        group.items.map((item) => item.key),
      ),
    ).toEqual(['user', 'diagnostics', 'archived']);
  });
});
