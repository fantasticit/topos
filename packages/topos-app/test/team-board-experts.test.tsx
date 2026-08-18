/**
 * 派出专家团之后**看板上要有人**。
 *
 * 此前那块看板只认 `blackboard_write` 定稿，而派子代理压根不写黑板——于是派完之后
 * 看板永远是空的，连"团队"这一档都不出现（它的显示条件是配了团队）。实测原话：
 * 「让派出专家团后，没有看到 teamboard 的 ux 渲染」。
 *
 * 判据是结构：每个在飞/已回的专家一条 `[data-expert-id]`，状态进 `data-expert-status`。
 * 不断言文案。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ConnectorsPane } from '@/AppPanes.js';
import { TeamBoard, emptyBoard } from '@/TeamBoard.js';
import { expertsOf } from '@/team-experts.js';
import type { GuiRow } from '@/transcript-model.js';

afterEach(() => {
  cleanup();
});

const ROWS: readonly GuiRow[] = [
  {
    id: 'subagent-sa-1',
    kind: 'subagent',
    seq: 1,
    frozen: false,
    name: '审查员',
    preview: '核对协议版本闸门',
    status: 'running',
  },
  {
    id: 'subagent-sa-2',
    kind: 'subagent',
    seq: 2,
    frozen: true,
    name: '调研员',
    preview: '三家端点的定价',
    status: 'completed',
  },
  { id: 'text-1', kind: 'text', seq: 3, frozen: true, text: '不是子代理' },
];

describe('专家团看板', () => {
  it('从转录行取出专家，保留状态与任务', () => {
    const experts = expertsOf(ROWS);

    expect(experts.map((expert) => [expert.id, expert.expert, expert.status])).toEqual([
      ['sa-1', '审查员', 'running'],
      ['sa-2', '调研员', 'completed'],
    ]);
    expect(experts[0]?.task).toBe('核对协议版本闸门');
  });

  it('看板把专家画成一段，黑板那段照旧', () => {
    render(<TeamBoard board={emptyBoard()} experts={expertsOf(ROWS)} />);

    expect(document.querySelectorAll('[data-expert-id]')).toHaveLength(2);
    expect(
      document.querySelector('[data-expert-id="sa-1"]')?.getAttribute('data-expert-status'),
    ).toBe('running');
  });

  it('没配团队但有专家在飞时，团队那一档也要出现', () => {
    render(<ConnectorsPane teams={[]} dispatched={expertsOf(ROWS)} />);

    expect(document.querySelector('[data-tab="teams"]')).not.toBeNull();
  });

  it('既没团队也没专家时不摆空档', () => {
    render(<ConnectorsPane teams={[]} dispatched={[]} />);

    expect(document.querySelector('[data-tab="teams"]')).toBeNull();
  });
});

describe('接线：App 把转录里的专家喂给看板', () => {
  it('走到连接器路由时，团队那一档由子代理行撑出来', async () => {
    const { App } = await import('@/App.js');
    const { initialState } = await import('@/app-state.js');
    const { emptyTranscript } = await import('@/transcript-model.js');

    render(
      <App
        initial={{ ...initialState(), route: 'connectors' }}
        transcript={{ ...emptyTranscript(), rows: [...ROWS] }}
      />,
    );

    expect(document.querySelector('[data-tab="teams"]')).not.toBeNull();
  });
});
