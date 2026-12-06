import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import type { Tool, ToolExtension } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginDataScopeKind,
  PluginLifecycleContribution,
  PluginRegistrar,
  PluginScopeContext,
  ToolExtensionContribution,
} from '@topos/plugin-node-api';
import { sensitiveRefs } from '@/authority/sensitive-refs.js';
import { sessionSites } from '@/authority/session-sites.js';
import { HANDOFF_SURFACE_ID, PLUGIN_ID } from '@/handoff-methods.js';
import { LIVE_SURFACE_ID } from '@/live-methods.js';
import { handoffBrake } from '@/tool/handoff.js';
import { browserKernels } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import plugin from '@/plugin.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';

const URL_A = 'http://127.0.0.1:8001/a';
const ORIGIN_A = 'http://127.0.0.1:8001';

/** 一个已经起了浏览器的内核。 */
async function runningKernel() {
  const launcher = fakeLauncher();
  const kernel = createBrowserKernel({ launch: launcher.launch });
  await kernel.open('s1', URL_A);
  return { kernel, launcher };
}

/** 激活插件，按种类取出它登记的贡献。 */
async function activated() {
  const register = vi.fn();
  await plugin.activate({ register } as unknown as PluginRegistrar);
  const manifest = parseToposPluginManifest(await readFile('package.json', 'utf8'));
  const of = (kind: string) => register.mock.calls.filter(([registered]) => registered === kind);
  return { manifest, register, of, lifecycles: of('lifecycle') };
}

function scopeOf<K extends PluginDataScopeKind>(kind: K, id: string) {
  const listeners = new Set<() => void>();
  const context = {
    kind,
    scope: {
      assertActive: () => ({ id }),
      onInvalidate: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  } as unknown as PluginScopeContext<K>;
  return { context, listeners };
}

/** 对登记的工具贡献求值，取出它交给平台的工具。 */
function toolsOf(contribution: unknown): readonly Tool[] {
  const extension = (contribution as ToolExtensionContribution).toolExtension;
  const context = {
    run: { session: { sessionId: 'manifest-check', workspace: { userId: 'u', process: {} } } },
    config: {},
  } as unknown as Parameters<ToolExtension>[0];
  return extension(context);
}

describe('插件清单与注册', () => {
  it('清单通过平台的清单校验，缺省启用，数据只落在自己的命名空间', async () => {
    const { manifest } = await activated();
    expect(manifest.capability).toMatchObject({ key: 'browser-automation', defaultEnabled: true });
    expect(manifest.declares.storage).toEqual([
      expect.objectContaining({ scope: 'user', dataDir: 'browser-automation' }),
    ]);
  });

  it('注册的贡献与清单声明逐项一致', async () => {
    const { manifest, register, of } = await activated();
    const declares = manifest.declares;
    expect(of('lifecycle').map((one) => one[1])).toEqual(
      (declares.lifecycles ?? []).map((one) => (one as { id: string }).id),
    );
    expect(of('tool').map((one) => one[1])).toEqual(declares.tools.map((tool) => tool.id));
    expect(of('control').map((one) => one[1])).toEqual(declares.controls);
    expect(declares.readiness?.status).toBe(of('control')[0]?.[1]);
    expect(of('surface').map((one) => one[1])).toEqual(declares.surfaces.map((one) => one.id));
    expect(register.mock.calls).toHaveLength(
      of('lifecycle').length + of('tool').length + of('control').length + of('surface').length,
    );
  });

  it('声明了工具审批规则访问：「已授权的网站」的 control 才拿得到平台端口', async () => {
    const { manifest } = await activated();
    expect(manifest.declares.toolApprovalAccess).toBe(true);
  });

  it('设置页界面的定义与清单逐字段一致，放在数据与安全分组，入口指向打包产物', async () => {
    const { manifest, of } = await activated();
    const [declared] = manifest.declares.surfaces;
    const registered = of('surface')[0]?.[2] as {
      definition: Record<string, unknown>;
      entry: string;
      export: string;
    };
    expect(registered.definition).toEqual(declared);
    expect(declared).toMatchObject({
      slot: 'settings',
      settingsPlacement: 'pane',
      settingsGroup: 'data-security',
    });
    expect(registered.entry).toBe(declared?.entry);
    expect(Object.keys(await import('@/surface/embedded.js'))).toContain(registered.export);
  });

  it('实时画面页签声明在对话页签槽，与设置页同一个嵌入产物、另一个导出', async () => {
    const { manifest, of } = await activated();
    const declared = manifest.declares.surfaces.find((one) => one.id === LIVE_SURFACE_ID);
    const registered = of('surface').find((one) => one[1] === LIVE_SURFACE_ID)?.[2] as {
      definition: Record<string, unknown>;
      entry: string;
      export: string;
    };
    expect(registered.definition).toEqual(declared);
    expect(declared).toMatchObject({ slot: 'conversation-tab', execution: 'embedded' });
    expect(registered.entry).toBe(declared?.entry);
    expect(Object.keys(await import('@/surface/embedded.js'))).toContain(registered.export);
  });

  it('接管卡界面声明在输入请求槽，标识与工具发出的请求一致，入口是独立页面', async () => {
    const { manifest, of } = await activated();
    const declared = manifest.declares.surfaces.find((one) => one.id === HANDOFF_SURFACE_ID);
    const registered = of('surface').find((one) => one[1] === HANDOFF_SURFACE_ID)?.[2] as {
      definition: Record<string, unknown>;
      entry: string;
      export: string;
    };
    expect(registered.definition).toEqual(declared);
    expect(declared).toMatchObject({ slot: 'input-request', layout: 'inline' });
    expect(declared?.execution).toBeUndefined();
    expect(registered.entry).toBe(declared?.entry);
    expect(declared?.entry).toMatch(/\.html$/u);
    expect(Object.keys(await import('@/surface/handoff/standalone.js'))).toContain(
      registered.export,
    );
  });

  it('运行时交出的工具与清单声明的名字、标题、图标、摘要规格一致；摘要只取网址', async () => {
    const { manifest, of } = await activated();
    const tools = toolsOf(of('tool')[0]?.[2]);
    expect(tools.map((tool) => tool.name)).toEqual(manifest.declares.tools.map((tool) => tool.id));
    const [tool] = tools;
    const [declared] = manifest.declares.tools;
    expect(tool?.uiPresentation).toEqual({
      title: declared?.title,
      icon: declared?.icon?.name,
      tone: declared?.presentation?.tone,
      summary: declared?.presentation?.summary,
    });
    expect(tool?.uiPresentation?.summary?.fields).toEqual(['url']);
    expect(tool?.security).toMatchObject({ effect: 'external' });
    expect(tool?.security?.networkAccess).toBeUndefined();
  });

  it('接管卡请求里的插件标识就是清单里的插件标识：应用据它找到接管卡界面', async () => {
    const { manifest } = await activated();
    expect(PLUGIN_ID).toBe(manifest.id);
  });

  it('清单为这件工具声明了对会话工具访问开放：不声明的话，由别的插件执行的会话里用不到它', async () => {
    const { manifest } = await activated();
    expect(manifest.declares.tools.map((tool) => [tool.id, tool.sessionAccess])).toEqual([
      ['browser_automation', true],
    ]);
  });
});

describe('用户作用域与浏览器的寿命', () => {
  it('用户作用域失效时关掉该用户的浏览器，别的用户的不动', async () => {
    const { lifecycles } = await activated();
    const lifecycle = lifecycles[0]?.[2] as PluginLifecycleContribution;
    const mine = await runningKernel();
    const theirs = await runningKernel();
    await browserKernels.acquire('user-one', '/a/chrome', () => mine.kernel);
    await browserKernels.acquire('user-two', '/a/chrome', () => theirs.kernel);
    const { context, listeners } = scopeOf('user', 'user-one');
    await lifecycle.openUser?.(context);
    expect(listeners.size).toBe(1);
    listeners.forEach((listener) => listener());
    await vi.waitFor(() => expect(mine.launcher.browser.closeCalls).toBe(1));
    expect(theirs.launcher.browser.closeCalls).toBe(0);
    await browserKernels.closeUser('user-two');
  });

  it('生命周期资源关闭时同样关掉浏览器，并撤掉失效监听', async () => {
    const { lifecycles } = await activated();
    const lifecycle = lifecycles[0]?.[2] as PluginLifecycleContribution;
    const mine = await runningKernel();
    await browserKernels.acquire('user-three', '/a/chrome', () => mine.kernel);
    const { context, listeners } = scopeOf('user', 'user-three');
    const resource = await lifecycle.openUser?.(context);
    await resource?.close();
    expect(mine.launcher.browser.closeCalls).toBe(1);
    expect(listeners.size).toBe(0);
  });
});

describe('会话作用域与标签页的寿命', () => {
  /** 一个用户的浏览器里，两个会话各开一个标签页，并各有站点登记。 */
  async function twoSessions(userId: string) {
    const launcher = fakeLauncher();
    const kernel = createBrowserKernel({ launch: launcher.launch });
    await browserKernels.acquire(userId, '/a/chrome', () => kernel);
    const ending = await kernel.open('session-ending', URL_A);
    const staying = await kernel.open('session-staying', URL_A);
    sessionSites.observe('session-ending', ending.tab);
    sessionSites.observe('session-staying', staying.tab);
    const submits = { '1.e3': { click: 'password' } } as const;
    sensitiveRefs.record('session-ending', ending.tab.id, submits);
    sensitiveRefs.record('session-staying', staying.tab.id, submits);
    handoffBrake.engage('session-ending', ending.tab.id);
    handoffBrake.engage('session-staying', staying.tab.id);
    return { kernel, launcher, ending, staying };
  }

  it('会话资源关闭时关掉它的标签页并忘掉它的站点登记；浏览器与别的会话不动', async () => {
    const { lifecycles } = await activated();
    const lifecycle = lifecycles[0]?.[2] as PluginLifecycleContribution;
    const { kernel, launcher, ending, staying } = await twoSessions('user-four');
    const { context, listeners } = scopeOf('session', 'session-ending');
    const resource = await lifecycle.openSession?.(context);
    expect(listeners.size).toBe(1);
    await resource?.close();
    expect(listeners.size).toBe(0);
    expect(await kernel.list('session-ending')).toEqual([]);
    expect(sessionSites.originOfTab('session-ending', ending.tab.id)).toBeUndefined();
    expect(await kernel.list('session-staying')).toHaveLength(1);
    expect(sessionSites.originOfTab('session-staying', staying.tab.id)).toBe(ORIGIN_A);
    const step = { kind: 'click', ref: '1.e3' } as const;
    expect(sensitiveRefs.submitOf('session-ending', ending.tab.id, step)).toBeUndefined();
    expect(sensitiveRefs.submitOf('session-staying', staying.tab.id, step)).toBe('password');
    expect(handoffBrake.engaged('session-ending', ending.tab.id)).toBe(false);
    expect(handoffBrake.engaged('session-staying', staying.tab.id)).toBe(true);
    expect(launcher.browser.closeCalls).toBe(0);
    sessionSites.endSession('session-staying');
    sensitiveRefs.endSession('session-staying');
    handoffBrake.endSession('session-staying');
    await browserKernels.closeUser('user-four');
  });

  it('会话作用域失效时同样收回', async () => {
    const { lifecycles } = await activated();
    const lifecycle = lifecycles[0]?.[2] as PluginLifecycleContribution;
    const { kernel, launcher } = await twoSessions('user-five');
    const { context, listeners } = scopeOf('session', 'session-ending');
    await lifecycle.openSession?.(context);
    listeners.forEach((listener) => listener());
    await vi.waitFor(() => expect(launcher.browser.pages[0]?.closed).toBe(true));
    expect(await kernel.list('session-staying')).toHaveLength(1);
    sessionSites.endSession('session-staying');
    await browserKernels.closeUser('user-five');
  });
});
