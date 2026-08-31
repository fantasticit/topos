import { describe, expect, it, vi } from 'vitest';
import { createUiExtensionRegistry, createPresentationRegistry } from '@/index.js';
import { createUiModuleHost } from '@/module-host.js';
import type { UiModule } from '@/module.js';

function fixture() {
  const ui = createUiExtensionRegistry();
  const presentations = createPresentationRegistry();
  const onError = vi.fn();
  return { ui, presentations, onError, host: createUiModuleHost(ui, presentations, onError) };
}
function moduleOf(owner: string, connect = vi.fn()): UiModule {
  return {
    owner,
    connect,
    presentation: {
      tools: {
        [`${owner}_tool`]: { label: owner, tone: 'neutral', icon: 'tool', output: 'plain' },
      },
    },
    activateUi(registrar) {
      registrar.register('nav.item', {
        id: `${owner}:nav`,
        label: owner,
        route: `plugin:${owner}:main`,
        mount: () => undefined,
      });
    },
  };
}
describe('统一界面模块生命周期', () => {
  it('安装前的禁用意图阻止迟到模块激活，之后明确启用才连接', async () => {
    const { host, ui, presentations } = fixture();
    const connect = vi.fn();
    host.setServices(() => ({}));
    await host.setEnabled('delayed', false);
    const installed = host.install(moduleOf('delayed', connect));
    await installed.ready;
    expect(ui.list('nav.item')).toHaveLength(0);
    expect(presentations.tool('delayed_tool')).toBeUndefined();
    expect(connect).not.toHaveBeenCalled();
    await host.setEnabled('delayed', true);
    expect(connect).toHaveBeenCalledOnce();
    expect(ui.list('nav.item')).toHaveLength(1);
    installed.dispose();
  });
  it('卸载重装不能清空已保存的禁用意图', async () => {
    const { host, ui } = fixture();
    const first = host.install(moduleOf('reinstalled'));
    await first.ready;
    await host.setEnabled('reinstalled', false);
    first.dispose();
    const connect = vi.fn();
    host.setServices(() => ({}));
    const second = host.install(moduleOf('reinstalled', connect));
    await second.ready;
    expect(ui.list('nav.item')).toHaveLength(0);
    expect(connect).not.toHaveBeenCalled();
    second.dispose();
  });
  it('禁用同时撤销座位、呈现和后台连接，重启后可重新注册', async () => {
    const { host, ui, presentations } = fixture();
    const dispose = vi.fn();
    const connect = vi.fn(() => dispose);
    host.setServices(() => ({}));
    const installed = host.install(moduleOf('fixture', connect));
    await installed.ready;
    expect(connect).toHaveBeenCalledTimes(1);
    expect(ui.list('nav.item')).toHaveLength(1);
    expect(presentations.tool('fixture_tool')).toBeDefined();
    await host.setEnabled('fixture', false);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(ui.list('nav.item')).toHaveLength(0);
    expect(presentations.tool('fixture_tool')).toBeUndefined();
    await host.setEnabled('fixture', true);
    expect(connect).toHaveBeenCalledTimes(2);
    installed.dispose();
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(host.module('fixture')).toBeUndefined();
  });
  it('激活失败回滚呈现，不连接，也不阻断独立模块', async () => {
    const { host, ui, presentations, onError } = fixture();
    host.setServices(() => ({}));
    const connect = vi.fn();
    const bad = host.install({
      ...moduleOf('bad', connect),
      activateUi() {
        throw new Error('bad');
      },
    });
    await expect(bad.ready).rejects.toThrow('bad');
    await host.install(moduleOf('good')).ready;
    expect(connect).not.toHaveBeenCalled();
    expect(presentations.tool('bad_tool')).toBeUndefined();
    expect(ui.list('nav.item').map((item) => item.owner)).toEqual(['good']);
    expect(onError).toHaveBeenCalledWith('bad', expect.any(Error));
  });
  it('卸载期间未完成的连接返回后立刻清理，不能复活模块', async () => {
    const { host, ui } = fixture();
    let resolve!: (dispose: () => void) => void;
    const late = new Promise<() => void>((done) => {
      resolve = done;
    });
    host.setServices(() => ({}));
    const installed = host.install(
      moduleOf(
        'late',
        vi.fn(() => late),
      ),
    );
    await installed.ready;
    installed.dispose();
    const dispose = vi.fn();
    resolve(dispose);
    await late;
    expect(dispose).toHaveBeenCalledOnce();
    expect(ui.list('nav.item')).toHaveLength(0);
  });
  it('卸载期间未完成的注册不能提交，旧清理不影响同owner的新实例', async () => {
    const { host, ui } = fixture();
    let resolve!: () => void;
    const gate = new Promise<void>((done) => {
      resolve = done;
    });
    const delayed = moduleOf('same');
    const old = host.install({
      ...delayed,
      async activateUi(registrar) {
        await gate;
        return delayed.activateUi(registrar);
      },
    });
    const failure = expect(old.ready).rejects.toThrow();
    old.dispose();
    await host.install(moduleOf('same')).ready;
    resolve();
    await failure;
    expect(ui.list('nav.item')).toHaveLength(1);
  });
  it('服务替换仅重连，不重挂UI，错误观察者抛错也不阻断释放', async () => {
    const ui = createUiExtensionRegistry();
    const host = createUiModuleHost(ui, createPresentationRegistry(), () => {
      throw new Error('observer');
    });
    const dispose = vi.fn(() => {
      throw new Error('cleanup');
    });
    const connect = vi.fn(() => dispose);
    host.setServices(() => ({}));
    const installed = host.install(moduleOf('fixture', connect));
    await installed.ready;
    host.setServices(() => ({}));
    expect(connect).toHaveBeenCalledTimes(2);
    expect(ui.list('nav.item')).toHaveLength(1);
    expect(installed.dispose).not.toThrow();
    expect(ui.list('nav.item')).toHaveLength(0);
  });
});
