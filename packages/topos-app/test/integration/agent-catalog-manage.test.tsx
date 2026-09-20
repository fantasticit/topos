/**
 * **接线检查：Agent 那一档的一片网格，从卡片一路走到宿主。**
 *
 * 本批刚踩过一次「漏接线与故意不接在屏幕上一模一样、两边用例还都绿着」
 * （`AvatarField` 的降级）。这一档守的正是那一段：
 *
 *  1. 自建 Agent 与随应用提供的那些**在同一片网格里**，不再分两节；
 *  2. 自建那一位的**改与删真的在详情弹窗里**，删下去宿主收到的是 `agent.remove`；
 *  3. 随应用提供的那一张**两件都没有**——它的正文住在包里，改不动；
 *  4. **运行时的影子一张卡都不出现**（D1）。
 *
 * 断言一律落在结构标识（`data-summon-card` / `data-summon-remove` / 可访问名）与
 * 宿主真收到的 JSON-RPC 上，不读渲染文案。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
});

type FakeHost = ReturnType<typeof createFakeHost>;

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

/** 随应用提供的那一张：正文住在包里，改不动也不该给编辑。 */
const PACKAGE_CARD = {
  id: 'designer',
  kind: 'expert',
  lead: 'designer',
  displayName: '设计顾问',
  members: [],
  skills: [],
  source: 'package',
  removable: true,
  providerId: 'designer-plugin',
};

/** 这个工作区自建的那一位。宿主把它按同一批栏位摆进同一份清单。 */
const OWN_CARD = {
  id: 'reviewer',
  kind: 'expert',
  lead: 'reviewer',
  displayName: '代码评审员',
  members: [],
  skills: [],
  source: 'package',
  workspaceId: 'main',
};

/** 「本机发现」当年铸的那一份：标识与 agent 名都是通道名。 */
const SHADOW_CARD = {
  id: 'local-codex',
  kind: 'expert',
  lead: 'local-codex',
  displayName: 'Codex',
  members: [],
  skills: [],
  source: 'package',
  workspaceId: 'main',
};

const OWN_PROFILE = {
  id: 'reviewer',
  expert: 'reviewer',
  displayName: '代码评审员',
  description: '复核改动',
  instructions: '只报阻断问题',
  tools: [],
  writable: true,
  runtime: { kind: 'topos' },
};

const SHADOW_PROFILE = {
  id: 'local-codex',
  expert: 'local-codex',
  displayName: 'Codex',
  description: '通过本机 Codex 执行协作任务',
  instructions: '严格按工作项要求执行。',
  tools: [],
  writable: true,
  runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
};

function stub(host: FakeHost, rows: Readonly<Record<string, unknown>>): FakeHost {
  const answers: Record<string, unknown> = {
    'workspace.list': [{ id: 'main', name: 'main' }],
    'capability.list': [
      {
        id: 'team',
        enabled: true,
        selfEnabled: true,
        requires: [],
        packageName: '@topos/plugin-team',
      },
    ],
    'session.list-all': [],
    'summon.list': { experts: [PACKAGE_CARD, OWN_CARD, SHADOW_CARD], teams: [] },
    'agent.list': { profiles: [OWN_PROFILE, SHADOW_PROFILE] },
    ...rows,
  };
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    const reply = await original(method, params);
    return method in answers ? answers[method] : reply;
  };
  return host;
}

function cardOf(id: string): Element | null {
  return document.querySelector(`[data-summon-card="${id}"]`);
}

async function openDetail(user: ReturnType<typeof userEvent.setup>, id: string): Promise<void> {
  await waitUntil(() => cardOf(id) !== null);
  await user.click(cardOf(id) as Element);
  await waitUntil(() => document.querySelector(`[data-summon-detail="${id}"]`) !== null);
}

describe('Agent 那一档的一片网格', () => {
  it('自建与随应用提供的进同一片网格，运行时的影子一张卡都没有', async () => {
    const host = stub(createFakeHost(), {});
    render(<App bridge={host} initial={{ ...initialState(), route: 'agent-collaboration' }} />);

    await waitUntil(() => cardOf('reviewer') !== null);

    expect(cardOf('designer')).not.toBeNull();
    /* 两张在同一个网格容器里：分成两节的实现在这一条上当场红。 */
    expect(cardOf('reviewer')?.parentElement).toBe(cardOf('designer')?.parentElement);
    expect(cardOf('local-codex')).toBeNull();
  });

  it('自建那一位的删除落在详情弹窗里，点下去宿主收到 agent.remove', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {});
    render(<App bridge={host} initial={{ ...initialState(), route: 'agent-collaboration' }} />);

    await openDetail(user, 'reviewer');
    await user.click(document.querySelector('[data-summon-remove="reviewer"]') as Element);
    await user.click(document.querySelector('[data-summon-remove-confirm="reviewer"]') as Element);

    await waitUntil(() => host.calls.some((one) => one.method === 'agent.remove'));
    expect(host.calls.find((one) => one.method === 'agent.remove')?.params).toMatchObject({
      id: 'reviewer',
      workspaceId: 'main',
    });
  });

  it('自建那一位的编辑也在详情弹窗里，点下去开出回填好的表单', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {});
    render(<App bridge={host} initial={{ ...initialState(), route: 'agent-collaboration' }} />);

    await openDetail(user, 'reviewer');
    await user.click(screen.getByRole('button', { name: '编辑 Agent 代码评审员' }));

    const name = await screen.findByRole('textbox', { name: '显示名称' });
    expect((name as HTMLInputElement).value).toBe('代码评审员');
  });

  /**
   * **随应用提供的那一张两件都没有。**
   *
   * 它仍有卡面上那枚卸载（`summon.remove` 卸整个插件，与这里说的删不是一件事），
   * 因此判据落在**详情弹窗里**：编辑按钮不在场，弹窗里那枚删除也不在场。
   */
  it('随应用提供的那一张，详情里既没有编辑也没有工作区删除', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {});
    render(<App bridge={host} initial={{ ...initialState(), route: 'agent-collaboration' }} />);

    await openDetail(user, 'designer');
    const detail = document.querySelector('[data-summon-detail="designer"]') as Element;

    expect(screen.queryByRole('button', { name: '编辑 Agent 设计顾问' })).toBeNull();
    expect(detail.querySelector('[data-summon-remove="designer"]')).toBeNull();
  });
});
