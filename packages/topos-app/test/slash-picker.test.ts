/**
 * `/` 唤起清单：针从草稿抽出，技能 / 专家同一套过滤，键盘步进夹在两端。
 */
import { describe, expect, it } from 'vitest';

import type { LaunchpadAsset } from '@/app-state.js';
import { slashNeedle, slashPicks, stepActive, revealDelta } from '@/slash-picker.js';

const skills: readonly LaunchpadAsset[] = [
  { kind: 'skill', id: 'research', workspaceId: 'w1', summary: '调研' },
  { kind: 'skill', id: 'drafting', workspaceId: 'w2', summary: '写稿' },
];
const experts: readonly LaunchpadAsset[] = [
  { kind: 'expert', id: 'reviewer', workspaceId: 'w1', summary: '审阅' },
];

describe('斜杠针', () => {
  it('只有以 / 开头、中间没有空白的草稿才算在挑', () => {
    expect(slashNeedle('hello')).toBeUndefined();
    expect(slashNeedle('/')).toBe('');
    expect(slashNeedle('/re')).toBe('re');
    expect(slashNeedle('/research more')).toBeUndefined();
  });
});

describe('斜杠清单', () => {
  it('空针下列出技能和专家，不含桌面端没有实现的斜杠命令', () => {
    const picks = slashPicks({ skills, experts, needle: '' });
    expect(picks.filter((item) => item.kind === 'skill').map((item) => item.id)).toEqual([
      'research',
      'drafting',
    ]);
    expect(picks.filter((item) => item.kind === 'expert').map((item) => item.id)).toEqual([
      'reviewer',
    ]);
    expect(picks.some((item) => item.id === 'help')).toBe(false);
    expect(picks[0]?.kind).toBe('skill');
  });

  it('按标识或摘要过滤，技能和专家都能命中', () => {
    expect(slashPicks({ skills, experts, needle: 'rev' }).map((item) => item.id)).toEqual([
      'reviewer',
    ]);
    expect(slashPicks({ skills, experts, needle: '写' }).map((item) => item.id)).toEqual([
      'drafting',
    ]);
  });
});

/**
 * 团队这一分区**与上面两类语义不同**：技能与专家被选中时插一段 `@skill{x}` 文本，
 * 团队被选中时发一次 `team.select`。因此消费端必须分得清它是哪一类——`kind` 就是
 * 那条分界线，这几条钉的正是它。
 */
describe('斜杠清单里的团队', () => {
  const teams = [
    { id: 'review', builtin: false },
    { id: 'research-brief', builtin: true },
  ];

  it('工作区自己登记的与包自带的都列得出来，且都标着 team', () => {
    const picks = slashPicks({ skills, experts, teams, needle: '' });
    const listed = picks.filter((item) => item.kind === 'team');
    expect(listed.map((item) => item.id)).toEqual(['review', 'research-brief']);
  });

  it('排在技能与专家之后——清单的显示顺序与键盘步进的下标必须是同一个顺序', () => {
    const picks = slashPicks({ skills, experts, teams, needle: '' });
    const kinds = picks.map((item) => item.kind);
    expect(kinds).toEqual(['skill', 'skill', 'expert', 'team', 'team']);
  });

  it('包自带的那几个带着一句说明，工作区自己登记的不带——清单里要分得出来', () => {
    const picks = slashPicks({ skills, experts, teams, needle: '' });
    const own = picks.find((item) => item.id === 'review');
    const packaged = picks.find((item) => item.id === 'research-brief');
    expect(own?.summary).toBe('');
    expect(packaged?.summary).not.toBe('');
  });

  it('按针过滤，和技能专家同一套', () => {
    const picks = slashPicks({ skills, experts, teams, needle: 'brief' });
    expect(picks.map((item) => item.id)).toEqual(['research-brief']);
  });

  it('一个团队都没有时这一分区整个不出现，不摆一行空的', () => {
    const picks = slashPicks({ skills, experts, teams: [], needle: '' });
    expect(picks.some((item) => item.kind === 'team')).toBe(false);
  });
});

describe('键盘步进', () => {
  it('到头不再往外走', () => {
    expect(stepActive(0, 3, -1)).toBe(0);
    expect(stepActive(2, 3, 1)).toBe(2);
    expect(stepActive(1, 3, 1)).toBe(2);
    expect(stepActive(0, 0, 1)).toBe(0);
  });
});

describe('清单把高亮滚进视口', () => {
  it('高亮在视口下方就向下滚', () => {
    expect(revealDelta({ top: 0, bottom: 100 }, { top: 90, bottom: 130 })).toBe(30);
  });

  it('高亮在视口上方就向上滚', () => {
    expect(revealDelta({ top: 50, bottom: 150 }, { top: 10, bottom: 40 })).toBe(-40);
  });

  it('已经露着就不滚', () => {
    expect(revealDelta({ top: 0, bottom: 100 }, { top: 20, bottom: 50 })).toBe(0);
  });
});
