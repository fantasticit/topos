import { describe, expect, it, vi } from 'vitest';

import type { ToposHost } from '@/host.js';
import {
  createPluginSettling,
  pluginsSettledFor,
  PLUGIN_INDEPENDENT_METHODS,
  type PluginSettling,
} from '@/plugin-activation-gate.js';

function hostWithCatalogSpy() {
  const emitCatalog = vi.fn();
  return { host: { emitCatalog } as unknown as ToposHost, emitCatalog };
}

function settlingOf(host: ToposHost, activate: () => Promise<void>, deferred = true) {
  const stderr = { write: vi.fn(() => true) };
  const settling: PluginSettling = createPluginSettling(host, {
    deferred,
    activate,
    trace: { mark: () => undefined },
    stderr,
  });
  return { settling, stderr };
}

/** 这个 Promise 现在落定了吗。靠两轮宏任务让出，不靠固定时长。 */
async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  return done;
}

describe('后台激活的闸', () => {
  it('激活期间依赖插件的方法要等，第一屏的方法不等', async () => {
    const { host } = hostWithCatalogSpy();
    let finish = (): void => undefined;
    const { settling } = settlingOf(
      host,
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await settling.beforeListening();
    settling.afterListening();

    const submit = pluginsSettledFor(host, 'session.submit');
    expect(await settled(submit)).toBe(false);
    expect(await settled(pluginsSettledFor(host, 'workspace.list'))).toBe(true);

    finish();
    expect(await settled(submit)).toBe(true);
  });

  it('发送消息与调用插件都不在放行名单上', () => {
    for (const method of ['session.submit', 'session.replay', 'plugin.call']) {
      expect(PLUGIN_INDEPENDENT_METHODS.has(method)).toBe(false);
    }
  });

  it('激活结束后广播目录失效，界面才知道要重读', async () => {
    const { host, emitCatalog } = hostWithCatalogSpy();
    const { settling } = settlingOf(host, async () => undefined);
    await settling.beforeListening();
    expect(emitCatalog).not.toHaveBeenCalled();

    settling.afterListening();

    await vi.waitFor(() => {
      expect(emitCatalog).toHaveBeenCalledOnce();
    });
  });

  it('激活失败也开闸并留痕，不让一个插件拖住全部请求', async () => {
    const { host } = hostWithCatalogSpy();
    const { settling, stderr } = settlingOf(host, () => Promise.reject(new Error('载入失败')));
    await settling.beforeListening();
    settling.afterListening();

    await pluginsSettledFor(host, 'session.submit');

    expect(stderr.write).toHaveBeenCalledOnce();
  });

  it('不是后台模式时在监听之前激活完，不留闸', async () => {
    const { host, emitCatalog } = hostWithCatalogSpy();
    const activate = vi.fn(async () => undefined);
    const { settling } = settlingOf(host, activate, false);

    await settling.beforeListening();
    settling.afterListening();

    expect(activate).toHaveBeenCalledOnce();
    expect(await settled(pluginsSettledFor(host, 'session.submit'))).toBe(true);
    expect(emitCatalog).not.toHaveBeenCalled();
  });
});
