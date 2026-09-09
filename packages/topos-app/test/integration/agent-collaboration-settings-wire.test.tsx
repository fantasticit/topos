// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

it('协作设置进入插件管理页', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'model.list') {
      return {
        channels: [
          {
            id: 'c1',
            displayName: '本地渠道',
            baseUrl: 'http://127.0.0.1:11434/v1',
            protocol: 'openai-compatible',
            auth: 'none',
            apiKeySet: false,
          },
        ],
        profiles: [
          {
            id: 'm1',
            channelId: 'c1',
            channelDisplayName: '本地渠道',
            displayName: '模型',
            remoteModelId: 'model',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: ['默认对话模型'],
          },
        ],
        currentId: 'm1',
      };
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'capability.list') {
      return [
        {
          id: 'team',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-team',
        },
      ];
    }
    return call(method, params);
  };
  const user = userEvent.setup();
  render(
    <App
      bridge={bridge}
      initial={{ ...initialState(), workspaceId: 'main', route: 'agent-collaboration' }}
    />,
  );

  const settings = await screen.findByRole('button', { name: '协作设置' });
  expect(settings.getAttribute('disabled')).toBeNull();
  await user.click(settings);

  await waitFor(() =>
    expect(document.querySelector('[data-nav="catalog"]')?.getAttribute('data-active')).toBe(
      'true',
    ),
  );
});

it('协作任务目录点击后打开原会话', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'capability.list') {
      return [
        {
          id: 'team',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-team',
        },
      ];
    }
    if (method === 'session.list') {
      return [
        {
          sessionId: 'team-task',
          workspaceId: 'main',
          phase: 'running',
          title: '产品发布演示',
          summon: { kind: 'team', id: 'delivery' },
        },
      ];
    }
    if (method === 'summon.list') {
      return {
        experts: [],
        teams: [
          {
            kind: 'team',
            id: 'first',
            lead: 'coordinator',
            displayName: '第一小队',
            members: ['planner'],
            people: { planner: { displayName: '规划 Agent', role: 'member' } },
            skills: [],
            source: 'workspace',
          },
          {
            kind: 'team',
            id: 'delivery',
            lead: 'coordinator',
            displayName: '交付小队',
            members: ['developer'],
            people: { developer: { displayName: '开发工程师', role: 'member' } },
            skills: [],
            source: 'workspace',
          },
        ],
      };
    }
    if (method === 'summon.current') {
      return { summoned: null };
    }
    if (method === 'agent.list') {
      return { profiles: [] };
    }
    return call(method, params);
  };
  const user = userEvent.setup();
  render(
    <App
      bridge={bridge}
      initial={{
        ...initialState(),
        workspaceId: 'main',
        currentSessionId: 'team-task',
        route: 'agent-collaboration',
      }}
    />,
  );

  await waitFor(() =>
    expect(screen.getByRole('button', { name: '交付小队' }).getAttribute('data-active')).toBe(
      'true',
    ),
  );
  const task = await waitFor(() => {
    const row = document.querySelector('[data-collaboration-task="team-task"]');
    expect(row).not.toBeNull();
    return row!;
  });
  await user.click(task);

  await waitFor(() => expect(bridge.attached).toContain('team-task'));
  expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('transcript');
});
