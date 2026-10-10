/**
 * **两种形态各挂一处，且挂的是同一个组件。**
 *
 * `ActiveDock` 是个接缝：这一段带着团队就渲染团队形态，否则渲染通用形态，两者**互斥**。
 * 所以「同一份内容同一时刻只出现一次」这条要钉的不是"两边加起来只有一份"，而是
 * **同一屏上只可能出现一节**——这份用例把那句话变成断言。
 *
 * 另一半同样要钉：**两处都真的挂上了**。本仓的教训正是其中一处被改好了而另一处没有
 * （`dock-shell.ts` 的文件头记着那次），而那种漏改不报错。
 *
 * **不给 `background` 这个 prop 时两种形态都一个节点都不多**——既有的每一条面板用例
 * 都不传它，这一条守的是"接这一节没有改动它们"。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  backgroundProcessViewOf,
  type BackgroundProcessPort,
} from '@/features/conversation/model/activity/background-processes.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import type { SummonPort } from '@/features/launchpad/application/use-summon.js';
import type { SummonCard } from '@/features/launchpad/model/summon-catalog.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

const WIDE_VIEWPORT = 1600;
const NOW = 1_700_000_000_000;
const COMMAND = 'pnpm --filter @topos/app dev --host 127.0.0.1 --port 5173';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: WIDE_VIEWPORT,
  });
});

afterEach(cleanup);

const TEAM: SummonCard = {
  kind: 'group',
  provider: '@fixture/roster',
  id: 'research-team',
  lead: 'chief-editor',
  displayName: '研究小组',
  members: ['chief-editor', 'researcher'],
  people: {
    'chief-editor': { displayName: '沈砚', profession: '研究主编', role: 'leader' },
    researcher: { displayName: '林澈', profession: '课题研究员', role: 'member' },
  },
};

const TREE: readonly WorkItemView[] = [
  {
    id: 'w1',
    title: '收集竞品端点',
    status: 'in_progress',
    scope: 'session',
    assignee: 'topos.team.member',
    assigneeRef: 'researcher',
  },
];

function summonPort(): SummonPort {
  return {
    experts: [],
    groups: [TEAM],
    summoned: { provider: '@fixture/roster', id: 'research-team' },
  };
}

function backgroundPort(): BackgroundProcessPort {
  return {
    view: backgroundProcessViewOf(
      [{ id: 'bg_1', command: COMMAND, status: 'running', startedAt: NOW - 60_000 }],
      NOW,
    ),
    stop: vi.fn(() => Promise.resolve()),
  };
}

describe('后台进程那一节在两种形态里各挂一处', () => {
  it('通用形态上有这一节', () => {
    render(<ActiveDock rows={[]} tree={TREE} background={backgroundPort()} />);

    expect(document.querySelector('[data-active-dock]')).not.toBeNull();
    expect(document.querySelectorAll('[data-background-section]')).toHaveLength(1);
  });

  it('团队形态上也有这一节，且是同一份内容', () => {
    render(
      <ActiveDock rows={[]} tree={TREE} summon={summonPort()} background={backgroundPort()} />,
    );

    expect(document.querySelector('[data-team-activity]')).not.toBeNull();
    expect(document.querySelectorAll('[data-background-section]')).toHaveLength(1);
    expect(document.querySelector('[data-background-command]')?.textContent).toBe(COMMAND);
  });

  it('两种形态互斥，因此同一屏上这一节只可能有一节——两块面板不会同时立着', () => {
    render(
      <ActiveDock rows={[]} tree={TREE} summon={summonPort()} background={backgroundPort()} />,
    );

    // 团队形态立着时，通用形态那块面板一个节点都没有。
    expect(document.querySelector('[data-active-dock]')).toBeNull();
    expect(document.querySelectorAll('[data-background-section]')).toHaveLength(1);
  });

  it('不给这个 prop 时两种形态都一个节点都不多', () => {
    const generic = render(<ActiveDock rows={[]} tree={TREE} />);
    const team = render(<ActiveDock rows={[]} tree={TREE} summon={summonPort()} />);

    expect(generic.container.querySelector('[data-background-section]')).toBeNull();
    expect(team.container.querySelector('[data-background-section]')).toBeNull();
  });

  it('团里的活全干完了，只剩一条后台进程在跑时，团队形态仍然摆得出来', () => {
    const doneTree: readonly WorkItemView[] = [
      {
        id: 'w1',
        title: '收集竞品端点',
        status: 'done',
        scope: 'session',
        assignee: 'topos.team.member',
        assigneeRef: 'researcher',
      },
    ];

    render(
      <ActiveDock rows={[]} tree={doneTree} summon={summonPort()} background={backgroundPort()} />,
    );

    expect(document.querySelector('[data-team-activity]')).not.toBeNull();
    expect(document.querySelector('[data-background-command]')?.textContent).toBe(COMMAND);
  });
});
