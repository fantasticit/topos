import { describe, expect, it, vi } from 'vitest';

import { connectPluginSurface, type PluginSurfaceEnvironment } from '@/client.js';

function environmentOf(channel: MessageChannel): {
  readonly environment: PluginSurfaceEnvironment;
  readonly posted: unknown[];
} {
  const posted: unknown[] = [];
  let listener: ((event: MessageEvent) => void) | undefined;
  const parent = {
    postMessage(message: unknown) {
      posted.push(message);
      queueMicrotask(() =>
        listener?.({
          source: parent,
          data: {
            kind: 'topos.surface.connected',
            surfaceId: 'fixture-route',
            generation: 3,
          },
          ports: [channel.port1],
        } as unknown as MessageEvent),
      );
    },
  };
  return {
    posted,
    environment: {
      href: 'http://127.0.0.1/plugin?nonce=nonce-1&generation=3',
      parent,
      addMessageListener(next) {
        listener = next;
      },
      removeMessageListener(next) {
        if (listener === next) {
          listener = undefined;
        }
      },
      randomId: () => 'request-1',
    },
  };
}

describe('surface client', () => {
  it('从短期 URL 取身份握手，并只经独占 MessagePort 调用 control', async () => {
    const channel = new MessageChannel();
    const { environment, posted } = environmentOf(channel);
    const requests: unknown[] = [];
    channel.port2.onmessage = (event) => {
      requests.push(event.data);
      const request = event.data as { requestId: string };
      channel.port2.postMessage({
        kind: 'topos.surface.response',
        requestId: request.requestId,
        outcome: { ok: true, value: { found: true } },
      });
    };
    const client = await connectPluginSurface('fixture-route', environment);
    expect(posted).toEqual([
      {
        kind: 'topos.surface.connect',
        protocol: { major: 1, minor: 8 },
        nonce: 'nonce-1',
        surfaceId: 'fixture-route',
        generation: 3,
      },
    ]);
    await expect(client.callControl('fixture.read', { value: 1 })).resolves.toEqual({
      found: true,
    });
    expect(requests).toEqual([
      {
        kind: 'topos.surface.request',
        requestId: 'request-1',
        capability: 'control.call',
        input: { method: 'fixture.read', params: { value: 1 } },
      },
    ]);
    client.close();
    channel.port2.close();
  });

  it('缺少连接身份时在发送握手前拒绝', async () => {
    const channel = new MessageChannel();
    const { environment, posted } = environmentOf(channel);
    expect(() =>
      connectPluginSurface('fixture-route', {
        ...environment,
        href: 'http://127.0.0.1/plugin',
      }),
    ).toThrow('连接身份');
    expect(posted).toEqual([]);
    channel.port1.close();
    channel.port2.close();
  });

  it('独占端口推送宿主外观并忽略无效状态', async () => {
    const channel = new MessageChannel();
    const { environment } = environmentOf(channel);
    const received: unknown[] = [];
    const acknowledgements: unknown[] = [];
    channel.port2.onmessage = (event) => acknowledgements.push(event.data);
    const client = await connectPluginSurface('fixture-route', {
      ...environment,
      applyAppearance: (appearance) => received.push(appearance),
    });
    channel.port2.postMessage({
      kind: 'topos.surface.appearance',
      scheme: 'dark',
      backgroundImage: 'on',
      revision: 1,
    });
    await until(() => received.length === 1);
    expect(received).toEqual([
      { kind: 'topos.surface.appearance', scheme: 'dark', backgroundImage: 'on', revision: 1 },
    ]);
    expect(acknowledgements).toEqual([
      {
        kind: 'topos.surface.appearance-ready',
        scheme: 'dark',
        backgroundImage: 'on',
        revision: 1,
      },
    ]);
    channel.port2.postMessage({
      kind: 'topos.surface.appearance',
      scheme: 'dim',
      backgroundImage: 'on',
    });
    channel.port2.postMessage({
      kind: 'topos.surface.appearance',
      scheme: 'light',
      backgroundImage: 'off',
    });
    await until(() => received.length === 2);
    expect(received).toEqual([
      { kind: 'topos.surface.appearance', scheme: 'dark', backgroundImage: 'on', revision: 1 },
      { kind: 'topos.surface.appearance', scheme: 'light', backgroundImage: 'off' },
    ]);
    expect(acknowledgements).toEqual([
      {
        kind: 'topos.surface.appearance-ready',
        scheme: 'dark',
        backgroundImage: 'on',
        revision: 1,
      },
      { kind: 'topos.surface.appearance-ready', scheme: 'light', backgroundImage: 'off' },
    ]);
    client.close();
    channel.port2.close();
  });

  it('等待界面主题提交后才确认最新外观，过期提交不回确认', async () => {
    const channel = new MessageChannel();
    const { environment } = environmentOf(channel);
    const acknowledgements: unknown[] = [];
    const commits: Array<() => void> = [];
    channel.port2.onmessage = (event) => acknowledgements.push(event.data);
    const client = await connectPluginSurface('fixture-route', {
      ...environment,
      applyAppearance: () => new Promise<void>((resolve) => commits.push(resolve)),
    });
    channel.port2.postMessage({
      kind: 'topos.surface.appearance',
      scheme: 'dark',
      backgroundImage: 'on',
      revision: 1,
    });
    await until(() => commits.length === 1);
    expect(acknowledgements).toEqual([]);
    channel.port2.postMessage({
      kind: 'topos.surface.appearance',
      scheme: 'light',
      backgroundImage: 'off',
      revision: 2,
    });
    await until(() => commits.length === 2);
    commits[0]?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(acknowledgements).toEqual([]);
    commits[1]?.();
    await until(() => acknowledgements.length === 1);
    expect(acknowledgements).toEqual([
      {
        kind: 'topos.surface.appearance-ready',
        scheme: 'light',
        backgroundImage: 'off',
        revision: 2,
      },
    ]);
    client.close();
    channel.port2.close();
  });

  it('界面里没人接手的 Esc 经独占端口转成 surface.dismiss；被 preventDefault / stopPropagation 认领的、组字中的与关闭后的都不转', async () => {
    const channel = new MessageChannel();
    const { environment } = environmentOf(channel);
    let keyListener: ((event: KeyboardEvent) => void) | undefined;
    const capabilities: string[] = [];
    channel.port2.onmessage = (event) => {
      capabilities.push((event.data as { capability: string }).capability);
    };
    const client = await connectPluginSurface('fixture-route', {
      ...environment,
      addKeyListener(next) {
        keyListener = next;
      },
      removeKeyListener(next) {
        if (keyListener === next) {
          keyListener = undefined;
        }
      },
    });
    const press = (init: Partial<KeyboardEvent>) =>
      keyListener?.({
        key: 'Escape',
        isComposing: false,
        defaultPrevented: false,
        ...init,
      } as KeyboardEvent);
    press({ defaultPrevented: true });
    press({ cancelBubble: true });
    press({ isComposing: true });
    press({ key: 'Enter' });
    press({});
    await until(() => capabilities.length > 0);
    expect(capabilities).toEqual(['surface.dismiss']);
    client.close();
    expect(keyListener).toBeUndefined();
    channel.port2.close();
  });
});

async function until(condition: () => boolean): Promise<void> {
  for (let tick = 0; tick < 200 && !condition(); tick += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

it('隔离页面将历史快捷键和鼠标侧键交给同一个宿主入口', async () => {
  const channel = new MessageChannel();
  const { environment } = environmentOf(channel);
  let key: ((event: KeyboardEvent) => void) | undefined;
  let mouse: ((event: MouseEvent) => void) | undefined;
  const requests: { capability: string; input: unknown }[] = [];
  channel.port2.onmessage = (event) => {
    requests.push(event.data);
    channel.port2.postMessage({
      kind: 'topos.surface.response',
      requestId: event.data.requestId,
      outcome: { ok: true, value: {} },
    });
  };
  const removeKeyListener = vi.fn(),
    removeMouseListener = vi.fn();
  const client = await connectPluginSurface('fixture-route', {
    ...environment,
    addKeyListener: (listener) => {
      key = listener;
    },
    addMouseListener: (listener) => {
      mouse = listener;
    },
    removeKeyListener,
    removeMouseListener,
  });
  key?.({
    metaKey: true,
    code: 'BracketLeft',
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent);
  mouse?.({ button: 4, preventDefault: vi.fn() } as unknown as MouseEvent);
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  expect(requests.map((request) => [request.capability, request.input])).toEqual([
    ['navigation.history', { direction: 'back' }],
    ['navigation.history', { direction: 'forward' }],
  ]);
  client.close();
  channel.port2.close();
  expect(removeKeyListener).toHaveBeenCalled();
  expect(removeMouseListener).toHaveBeenCalled();
});

it('界面调用失败保留稳定错误码供恢复逻辑区分', async () => {
  const channel = new MessageChannel();
  const { environment } = environmentOf(channel);
  channel.port2.onmessage = (event) => {
    channel.port2.postMessage({
      kind: 'topos.surface.response',
      requestId: event.data.requestId,
      outcome: { ok: false, code: 'PLUGIN_SURFACE_NOT_VISIBLE', message: '测试失败' },
    });
  };
  const client = await connectPluginSurface('fixture-route', environment);
  try {
    await expect(client.callControl('test.list', {})).rejects.toMatchObject({
      code: 'PLUGIN_SURFACE_NOT_VISIBLE',
    });
  } finally {
    client.close();
    channel.port2.close();
  }
});
