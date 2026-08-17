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
