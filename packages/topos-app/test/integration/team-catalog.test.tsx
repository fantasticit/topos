/**
 * **连接器页的「团队」档是一份静态目录，和技能那一档同一种东西。**
 *
 * 此前这一档画的是黑板——一块会话级的运行时看板。而它出不出现的判据里含着
 * `teams`（工作区登记的团队名），那份清单却从没被画出来：登记了团队的用户看到
 * 这一档亮着，点进去是一片空白。两件事分开之后，这一档只回答"这个工作区里有哪些
 * 团队"，人在哪、谁得出了什么结论归对话流。
 *
 * 判据落在结构与发出去的请求上，不断言文案、不断言颜色。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

afterEach(() => {
  cleanup();
});

const MEMBER_ROW: GuiRow = {
  id: 'member::阿岚::wi-77ab04',
  kind: 'member',
  seq: 1,
  frozen: false,
  name: '阿岚',
  expert: 'researcher',
  preview: '把协议闸门核一遍',
  status: 'running',
};

describe('团队档列的是这个工作区登记的团队', () => {
  it('登记过就每个一张卡，一个都不少', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane teams={['review', 'research-brief']} />);

    await user.click(document.querySelector('[data-tab="teams"]') as Element);

    await waitFor(() => {
      expect(document.querySelectorAll('[data-connector-kind="team"]')).toHaveLength(2);
    });
    expect(
      [...document.querySelectorAll('[data-connector-kind="team"]')].map((node) =>
        node.getAttribute('data-asset-id'),
      ),
    ).toEqual(['review', 'research-brief']);
  });

  it('一个团队都没登记就不摆这一档', () => {
    render(<ConnectorsPane teams={[]} />);

    expect(document.querySelector('[data-tab="teams"]')).toBeNull();
  });

  it('有成员在跑也撑不出这一档：那是运行时的事，不是目录里的事', async () => {
    const { App } = await import('@/app/App.js');
    const { initialState } = await import('@/app/composition/app-state.js');
    const { emptyTranscript } =
      await import('@/features/conversation/model/transcript/transcript-model.js');

    render(
      <App
        initial={{ ...initialState(), route: 'expert-skills' }}
        transcript={{ ...emptyTranscript(), rows: [MEMBER_ROW], lastSeq: 1 }}
      />,
    );

    expect(document.querySelector('[data-tab="teams"]')).toBeNull();
  });
});

describe('团章点得开，且只读', () => {
  it('点一张卡就把那个团队的团章读出来摆上', async () => {
    const user = userEvent.setup();
    const onReadTeam = vi.fn(async (name: string) => `# ${name} 的团章`);
    render(<ConnectorsPane teams={['review']} onReadTeam={onReadTeam} />);

    await user.click(document.querySelector('[data-tab="teams"]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-asset-id="review"]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-asset-id="review"]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-team-charter="review"]')).not.toBeNull();
    });
    expect(onReadTeam).toHaveBeenCalledWith('review');
    // 宿主没有 `team.write`：摆一个保存按钮就是摆一个点了必然失败的按钮。
    expect(document.querySelector('[data-asset-save]')).toBeNull();
    expect(
      document
        .querySelector('[data-team-charter="review"]')
        ?.getAttribute('data-asset-write-scope'),
    ).toBe('none');
  });

  it('读不出团章就不弹面板——一个空面板说不出是空着还是没读到', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane teams={['review']} onReadTeam={async () => undefined} />);

    await user.click(document.querySelector('[data-tab="teams"]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-asset-id="review"]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-asset-id="review"]') as Element);

    expect(document.querySelector('[data-team-charter]')).toBeNull();
  });
});

describe('接线：宿主给得出团章，界面才让卡片可点', () => {
  it('App 把 `team.read` 接到了团队卡上', async () => {
    const user = userEvent.setup();
    const { App } = await import('@/app/App.js');
    const { initialState } = await import('@/app/composition/app-state.js');
    const { createFakeHost } = await import('../fake-host.js');

    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      await inner(method, params);
      if (method === 'workspace.list') {
        return [{ id: 'w1', name: 'w1' }];
      }
      if (method === 'team.list') {
        return { names: ['review'] };
      }
      if (method === 'team.read') {
        return { body: '# 评审团' };
      }
      return inner(method, params);
    };

    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'expert-skills', workspaceId: 'w1' }}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-tab="teams"]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-tab="teams"]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-asset-id="review"]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-asset-id="review"]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-team-charter="review"]')).not.toBeNull();
    });
    expect(host.calls.some((call) => call.method === 'team.read')).toBe(true);
  });
});
