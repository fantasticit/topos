// @vitest-environment jsdom
/**
 * **执行导轨回到成员卡里**（执行导轨 B1，design §23.22）：外部运行时交回的过程由本插件折成卡上的
 * `trail`、在卡内画。判据只落在结构与状态属性上：导轨在卡里、几行、每行是哪一类、工具到了哪一步；
 * 跑着时导轨在场即不另摆进度正文，收场之后结论与导轨并排。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { MemberCardPayload } from '@/protocol/member-cards.js';
import { TeamMemberCard } from '@/surface-cards/MemberCard.js';

afterEach(cleanup);

const CARD: MemberCardPayload = {
  id: '阿岚::wi-1',
  member: '阿岚',
  expert: 'researcher',
  workItemId: 'wi-1',
  task: '最新一句进度',
  workTitle: '把协议闸门核一遍',
  status: 'running',
  execution: { kind: 'local-cli', provider: 'codex' },
  trail: [
    { kind: 'text', id: 'm1', text: '先摸清那份模型' },
    {
      kind: 'tool',
      id: 't1',
      frames: [
        {
          type: 'tool.started',
          callId: 't1',
          name: 'Bash',
          kind: 'exec',
          input: { command: 'rg -n slideLayout' },
        },
      ],
    },
    {
      kind: 'tool',
      id: 't2',
      frames: [
        { type: 'tool.started', callId: 't2', name: 'Edit', kind: 'edit', input: {} },
        { type: 'tool.finished', callId: 't2', name: 'Edit', kind: 'edit', status: 'error' },
      ],
    },
    { kind: 'status', text: '预览未生成', level: 'warn' },
  ],
};

describe('成员卡里的执行导轨', () => {
  it('跑着时导轨画在卡里，四类行各有标记；导轨在场就不再另摆进度正文', () => {
    const { container } = render(<TeamMemberCard member={CARD} />);
    const card = container.querySelector('[data-member-name="阿岚"]');
    const trail = card?.querySelector('[data-member-trail-rows]');

    expect(card?.getAttribute('data-member-turn-merged')).toBe('true');
    expect(trail?.getAttribute('data-member-trail-rows')).toBe('4');
    // 工具行就是转录里那张过程卡（同一个组件：`data-row="tool"`、带调用标识与状态）。
    expect(
      [...(trail?.querySelectorAll('[data-row]') ?? [])].map((row) => row.getAttribute('data-row')),
    ).toEqual(['text', 'tool', 'tool']);
    expect(
      [...(trail?.querySelectorAll('[data-row="tool"]') ?? [])].map((row) => [
        row.getAttribute('data-call-id'),
        row.getAttribute('data-frozen'),
        row.getAttribute('data-status'),
      ]),
    ).toEqual([
      ['t1', 'false', null],
      ['t2', 'true', 'failed'],
    ]);
    expect(trail?.querySelectorAll('[data-trail-kind="status"]')).toHaveLength(1);
    expect(card?.querySelector('[data-member-body]')).toBeNull();
    expect(card?.querySelector('[data-member-flow]')).not.toBeNull();
  });

  it('收场之后结论与导轨并排；没有过程的卡不画导轨', () => {
    const settled = render(
      <TeamMemberCard member={{ ...CARD, status: 'completed', task: '三处不一致' }} />,
    );
    expect(settled.container.querySelector('[data-member-trail-rows]')).not.toBeNull();
    expect(settled.container.querySelector('[data-member-body]')).not.toBeNull();
    cleanup();

    const bare = render(<TeamMemberCard member={{ ...CARD, trail: undefined }} />);
    expect(bare.container.querySelector('[data-member-trail-rows]')).toBeNull();
    expect(bare.container.querySelector('[data-member-turn-merged]')).toBeNull();
    expect(bare.container.querySelector('[data-member-body]')).not.toBeNull();
  });
});
