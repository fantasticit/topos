// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { openSessionLog } from '@topos/core';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';
import { createElement, useReducer } from 'react';
import userEvent from '@testing-library/user-event';
import { App } from '@/app/App.js';
import { act, cleanup, render, fireEvent, waitFor, renderHook } from '@testing-library/react';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import { useGuardedWorkspaceCommands } from '@/app/composition/use-guarded-navigation.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { expect, it, vi } from 'vitest';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import companions from '@test-plugin/companions';
import team from '@test-plugin/team';
import work from '@test-plugin/work';
import subagent from '@test-plugin/subagent';
import { dispatchControl } from '@/control.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { storedSessionPresentation } from '@/session-initialization.js';
import { openWorkspace } from '@host-test/support.js';
import { withLocalHost } from '@host-test/local-host-fixture.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';

function entry(name: string, module: ToposPluginModule) {
  return {
    manifest: parseToposPluginManifest(
      readFileSync(path.resolve('..', `topos-plugin-${name}`, 'package.json'), 'utf8'),
    ),
    activate: module.activate,
  };
}

it('真实 RPC 打开默认伙伴进入会话视图，首条问候仅一次且可恢复', async () => {
  const fixture = await startRuntimePlugins([
    entry('work', work),
    entry('subagent', subagent),
    entry('team', team),
    entry('companions', companions),
  ]);
  try {
    await withLocalHost(
      async (host) => {
        const submit = vi.spyOn(host, 'submit');
        installPluginCatalog(host, fixture.runtime.catalog, fixture.runtime);
        await openWorkspace(host);
        let rpcId = 0;
        const bridge = {
          call: async (method: string, params?: Record<string, unknown>) => {
            const response = await dispatchControl(host, {
              jsonrpc: '2.0',
              id: ++rpcId,
              method,
              params,
            });
            if ('error' in response) {
              throw new Error(response.error.message);
            }
            return response.result;
          },
        } as unknown as HostBridge;
        const section = (await bridge.call('plugin.call', {
          pluginId: '@topos/plugin-companions',
          method: 'companions.sidebar',
          params: { workspaceId: 'w1' },
        })) as { items: { key: string; sessionId: string }[] };
        const one = section.items[0]!;
        expect(one).toBeDefined();
        const call = () =>
          dispatchControl(host, {
            jsonrpc: '2.0',
            id: 1,
            method: 'plugin.call',
            params: {
              pluginId: '@topos/plugin-companions',
              method: 'companions.ensure-main',
              params: { id: one.key },
            },
          });
        expect(await call()).toMatchObject({ result: { sessionId: one.sessionId } });
        expect(await storedSessionPresentation(host, 'w1', one.sessionId)).toMatchObject({
          owner: '@topos/plugin-companions',
          presentation: { hidden: true, reusable: false },
        });
        expect(host.sessions.get(one.sessionId)).toMatchObject({
          workspaceId: 'w1',
          phase: 'idle',
        });
        expect(await call()).toMatchObject({ result: { sessionId: one.sessionId } });
        const view = renderHook(() => {
          const [state, dispatch] = useReducer(reduceApp, { ...initialState(), workspaceId: 'w1' });
          const [live, dispatchLive] = useReducer(reduceLive, emptyLive());
          const commands = useGuardedWorkspaceCommands({
            bridge,
            state,
            dispatch,
            dispatchLive,
            current: undefined,
            workspaces: [],
            onSend: undefined,
          });
          return { state, live, commands, dispatchLive };
        });
        await act(async () => {
          expect(
            await view.result.current.commands.handleBrowseHistory({
              route: 'transcript',
              workspaceId: 'w1',
              sessionId: one.sessionId,
            }),
          ).toBe(true);
        });
        expect(view.result.current.state).toMatchObject({
          route: 'transcript',
          currentSessionId: one.sessionId,
        });
        expect(view.result.current.live.sessions[0]?.presentation).toMatchObject({
          hidden: true,
          identity: { name: expect.any(String) },
        });
        await act(async () => view.result.current.dispatchLive({ type: 'hydrate', sessions: [] }));
        expect(view.result.current.live.sessions.map((session) => session.sessionId)).toContain(
          one.sessionId,
        );
        await act(async () => {
          await host.replayHistory((envelope) => {
            const parsed = parseClientEnvelope(envelope);
            if (parsed) {
              view.result.current.dispatchLive({ type: 'envelope', envelope: parsed });
            }
            return true;
          }, one.sessionId);
        });
        const visible = view.result.current.live.transcripts[one.sessionId]?.rows.filter(
          (row) => row.role === 'assistant',
        );
        expect(visible).toHaveLength(1);
        cleanup();
        const workspace = await host.workspaceOf('w1');
        const records = await openSessionLog({
          store: workspace.events,
          sessionId: one.sessionId,
        }).records();
        expect(records.filter((record) => record.value.type === 'assistant.message')).toHaveLength(
          1,
        );
        const profile = (await bridge.call('plugin.call', {
          pluginId: '@topos/plugin-companions',
          method: 'companions.get',
          params: { id: one.key },
        })) as { revision: number; greeting: string };
        expect(
          records
            .filter((record) => record.value.type === 'assistant.message')
            .map((record) => record.value),
        ).toMatchObject([{ text: profile.greeting.replace('{称呼}', '') }]);
        expect(visible?.[0]?.text).toBe(profile.greeting.replace('{称呼}', ''));
        expect(submit).not.toHaveBeenCalled();
        // 模拟内存会话表丢失，沿同一控制入口重新接入已有日志。
        host.sessions.remove(one.sessionId);
        await bridge.call('plugin.call', {
          pluginId: '@topos/plugin-companions',
          method: 'companions.ensure-main',
          params: { id: one.key },
        });
        let restored = emptyLive();
        await host.replayHistory((envelope) => {
          const parsed = parseClientEnvelope(envelope);
          if (parsed) {
            restored = reduceLive(restored, { type: 'envelope', envelope: parsed });
          }
          return true;
        }, one.sessionId);
        expect(
          restored.transcripts[one.sessionId]?.rows.filter((row) => row.role === 'assistant'),
        ).toHaveLength(1);
        const reset = (await bridge.call('plugin.call', {
          pluginId: '@topos/plugin-companions',
          method: 'companions.reset',
          params: { id: one.key, expectedRevision: profile.revision, requestId: 'reset-main' },
        })) as { canonicalSessionId: string };
        expect(reset.canonicalSessionId).not.toBe(one.sessionId);
        await bridge.call('plugin.call', {
          pluginId: '@topos/plugin-companions',
          method: 'companions.ensure-main',
          params: { id: one.key },
        });
        const resetRecords = await openSessionLog({
          store: workspace.events,
          sessionId: reset.canonicalSessionId,
        }).records();
        expect(
          resetRecords.filter((record) => record.value.type === 'assistant.message'),
        ).toHaveLength(1);
        expect(
          (await openSessionLog({ store: workspace.events, sessionId: one.sessionId }).records())
            .filter((record) => record.value.type === 'assistant.message')
            .map((record) => record.value),
        ).toEqual(
          records
            .filter((record) => record.value.type === 'assistant.message')
            .map((record) => record.value),
        );
      },
      { pluginContributions: fixture.runtime.registry },
    );
  } finally {
    await fixture.dispose();
  }
});

it('退出引导后真实侧栏打开无模型主会话，身份与问候可见且草稿不因发送丢失', async () => {
  const fixture = await startRuntimePlugins([
    entry('work', work),
    entry('subagent', subagent),
    entry('team', team),
    entry('companions', companions),
  ]);
  try {
    await withLocalHost(
      async (host) => {
        installPluginCatalog(host, fixture.runtime.catalog, fixture.runtime);
        await openWorkspace(host);
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 0,
          method: 'desktop.remember-name',
          params: { displayName: '核对用户' },
        });
        const listeners = new Set<(event: ReturnType<typeof parseClientEnvelope>) => void>();
        const deliver = (envelope: unknown) => {
          const parsed = parseClientEnvelope(envelope);
          if (parsed) {
            listeners.forEach((listener) => listener(parsed));
          }
        };
        const stop = host.onEnvelope(deliver);
        let rpcId = 0;
        const bridge = {
          call: async (method: string, params?: Record<string, unknown>) => {
            // 仅模型目录采用空配置夹具；会话、插件、导航与历史全部走真实控制面。
            if (method === 'model.list') {
              return { currentId: null, profiles: [], channels: [] };
            }
            const response = await dispatchControl(host, {
              jsonrpc: '2.0',
              id: ++rpcId,
              method,
              params,
            });
            if ('error' in response) {
              throw new Error(`${method}: ${response.error.message}`);
            }
            return response.result;
          },
          subscribe: (listener: (event: ReturnType<typeof parseClientEnvelope>) => void) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
          attach: (sessionId: string) => {
            void host.replayHistory(deliver, sessionId).then(() => host.attach(deliver, sessionId));
          },
          closed: new Promise<void>(() => undefined),
          close: () => undefined,
        } as unknown as HostBridge;
        const submit = vi.spyOn(host, 'submit');
        const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        const view = render(createElement(App, { bridge }));
        try {
          const exit = await view.findByRole('button', { name: '退出引导' }).catch(() => {
            throw new Error(
              view.container.querySelector('[data-submit-error]')?.textContent ?? 'no error',
            );
          });
          fireEvent.click(exit);
          const row = await waitFor(() => {
            const element = view.container.querySelector<HTMLElement>('[data-sidebar-item]');
            expect(element).not.toBeNull();
            return element!;
          });
          fireEvent.click(row);
          await waitFor(() => expect(host.sessions.list().length).toBeGreaterThan(0));
          await waitFor(() =>
            expect(view.container.querySelector('[data-composer-dock="bottom"]')).not.toBeNull(),
          );
          expect(view.container.querySelector('[data-onboarding]')).toBeNull();
          expect(
            (view.container.querySelector('[data-shell]') as HTMLElement | null)?.inert,
          ).not.toBe(true);
          const main = host.sessions.list()[0]!;
          expect(
            view.container
              .querySelector('main[data-main="transcript"]')
              ?.getAttribute('data-session-id'),
          ).toBe(main.sessionId);
          const resolved = (await bridge.call('session.resolve', {
            workspaceId: 'w1',
            sessionId: main.sessionId,
          })) as { presentation: { identity: { name: string; avatar: string } } };
          const avatar = view.container.querySelector<HTMLImageElement>('header img');
          expect(avatar?.src).toBe(resolved.presentation.identity.avatar);
          expect(avatar?.closest('button')?.textContent).toBe(resolved.presentation.identity.name);
          const profile = (await bridge.call('plugin.call', {
            pluginId: '@topos/plugin-companions',
            method: 'companions.get',
            params: { id: row.getAttribute('data-sidebar-item') },
          })) as { greeting: string };
          const greeting = profile.greeting.replace('{称呼}', '，核对用户');
          await waitFor(() => {
            const messages = view.container.querySelectorAll('article[data-role="assistant"]');
            expect(messages).toHaveLength(1);
            expect(messages[0]?.textContent).toContain(greeting);
          });
          const editor = view.container.querySelector<HTMLElement>('[data-composer-input]')!;
          expect(editor).not.toBeNull();
          expect(view.container.querySelector('[data-model-required]')).toBeNull();
          await userEvent.setup().type(editor, '请保留这段草稿');
          await userEvent
            .setup()
            .click(view.container.querySelector('[data-composer-send="send"]')!);
          const notice = view.container.querySelector<HTMLElement>('[data-model-required]');
          expect(notice).not.toBeNull();
          expect(notice?.hidden).toBe(false);
          expect(notice?.closest('form[data-composer]')).not.toBeNull();
          expect(submit).not.toHaveBeenCalled();
          expect(
            (view.container.querySelector('input[name="text"]') as HTMLInputElement).value,
          ).toBe('请保留这段草稿');
          fireEvent.click(view.container.querySelector('[data-model-required] button')!);
          await waitFor(() =>
            expect(
              document.querySelector('[data-settings-pane="model"]')?.getAttribute('aria-current'),
            ).toBe('page'),
          );
          expect(view.container.querySelector('[data-onboarding]')).toBeNull();
          expect(
            (view.container.querySelector('input[name="text"]') as HTMLInputElement).value,
          ).toBe('请保留这段草稿');
        } finally {
          view.unmount();
          canvas.mockRestore();
          stop();
          host.detach(deliver, host.sessions.list()[0]?.sessionId ?? '');
        }
      },
      { pluginContributions: fixture.runtime.registry },
    );
  } finally {
    await fixture.dispose();
  }
});
