import { describe, expect, it } from 'vitest';

import {
  revealDelta,
  slashAtLineStart,
  slashNeedle,
  slashEffectOf,
  slashPicks,
  stepActive,
} from '@/features/launchpad/model/slash-picker.js';

const experts = [{ kind: 'expert' as const, id: 'reviewer', workspaceId: 'w1', summary: '审阅' }];

describe('斜杠针', () => {
  it('只在行首或空白后识别斜杠，并在出现空白后结束', () => {
    expect(slashNeedle('hello')).toBeUndefined();
    expect(slashNeedle('/')).toBe('');
    expect(slashNeedle('/re')).toBe('re');
    expect(slashNeedle('/research more')).toBeUndefined();
    expect(slashNeedle('正文 /re')).toBe('re');
    expect(slashNeedle('src/main')).toBeUndefined();
    expect(slashNeedle('http://127.0.0.1')).toBeUndefined();
  });
});

describe('斜杠命令位置', () => {
  it('只有整条草稿开头且尚无参数时才视为命令清单', () => {
    expect(slashAtLineStart('/')).toBe(true);
    expect(slashAtLineStart('/deploy')).toBe(true);
    expect(slashAtLineStart('正文 /deploy')).toBe(false);
    expect(slashAtLineStart('/deploy prod')).toBe(false);
  });
});

describe('斜杠清单', () => {
  it('置前来源排在命令与专家前，候选图像引用穿过清单', () => {
    const image = { owner: '@fixture/a', read: 'items.image', params: { id: 'a' }, revision: 'r1' };
    const picks = slashPicks({
      needle: '',
      experts,
      commands: [{ name: 'run', summary: '执行', action: { kind: 'insert', template: '执行' } }],
      extensions: [
        {
          owner: '@fixture/a',
          source: 'items',
          title: '候选',
          mentionKind: 'item',
          placement: 'leading',
          candidates: [{ id: 'a', label: '甲', image }],
        },
      ],
    });
    expect(picks.map((item) => item.id)).toEqual(['a', 'run', 'reviewer']);
    expect(picks[0]?.image).toEqual(image);
  });
  it('列出插件候选，过滤后保留来源与引用类型', () => {
    const picks = slashPicks({
      experts: [],
      needle: '研究',
      extensions: [
        {
          owner: '@fixture/a',
          source: 'guides',
          title: '可用指引',
          mentionKind: 'guide',
          candidates: [{ id: 'research', label: '研究', detail: '资料归纳' }],
        },
      ],
    });
    expect(picks).toMatchObject([{ kind: 'extension', id: 'research', section: '可用指引' }]);
    expect(slashEffectOf(picks[0]!)).toEqual({ on: 'mention', kind: 'guide' });
  });
  it('列出专家并按标识或摘要过滤', () => {
    expect(slashPicks({ experts, needle: '' }).map((item) => item.id)).toEqual(['reviewer']);
    expect(slashPicks({ experts, needle: '审阅' }).map((item) => item.id)).toEqual(['reviewer']);
  });

  it('专家显示名与职业用于标题，稳定标识仍用于选择', () => {
    const picks = slashPicks({
      experts: [
        {
          kind: 'expert',
          id: 'engineer',
          workspaceId: 'w1',
          summary: '实现已确定的方案',
          displayName: '寇豆码',
          profession: '开发工程师',
        },
      ],
      needle: '',
    });

    expect(picks[0]).toMatchObject({ id: 'engineer', title: '寇豆码 · 开发工程师' });
  });

  it('召唤目录的一组排在专家之前，选中即按其来源召唤', () => {
    const picks = slashPicks({
      experts,
      summonGroups: [
        {
          kind: 'group',
          id: 'review',
          provider: '@fixture/roster',
          lead: 'lead',
          members: [],
          displayName: '评审组',
        } as never,
      ],
      needle: '',
    });

    expect(picks.map((item) => [item.kind, item.id, item.provider])).toEqual([
      ['summon-group', 'review', '@fixture/roster'],
      ['expert', 'reviewer', undefined],
    ]);
  });
});

describe('键盘步进', () => {
  it('首尾循环，空清单安全', () => {
    expect(stepActive(0, 3, -1)).toBe(2);
    expect(stepActive(2, 3, 1)).toBe(0);
    expect(stepActive(1, 3, 1)).toBe(2);
    expect(stepActive(0, 0, 1)).toBe(0);
  });
});

describe('清单滚动', () => {
  it('只在高亮项越出视口时返回滚动距离', () => {
    expect(revealDelta({ top: 0, bottom: 100 }, { top: 90, bottom: 130 })).toBe(30);
    expect(revealDelta({ top: 50, bottom: 150 }, { top: 10, bottom: 40 })).toBe(-40);
    expect(revealDelta({ top: 0, bottom: 100 }, { top: 20, bottom: 50 })).toBe(0);
  });
});
