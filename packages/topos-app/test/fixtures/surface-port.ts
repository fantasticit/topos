/**
 * jsdom 里替插件界面一侧说话的端口夹具：替换 `MessageChannel`，替 iframe 完成握手，
 * 再经拿到的独占端口发请求。只讲平台握手协议，不认任何插件。
 */
import { act, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

export class TestPort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  peer?: TestPort;

  postMessage(data: unknown): void {
    queueMicrotask(() => this.peer?.onmessage?.({ data } as MessageEvent));
  }

  start(): void {}

  close(): void {
    this.onmessage = null;
  }
}

class TestMessageChannel {
  readonly port1 = new TestPort();
  readonly port2 = new TestPort();

  constructor() {
    this.port1.peer = this.port2;
    this.port2.peer = this.port1;
  }
}

const NativeMessageChannel = globalThis.MessageChannel;

export function useTestMessageChannel(): void {
  globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
}

export function restoreMessageChannel(): void {
  globalThis.MessageChannel = NativeMessageChannel;
}

/** 替 `surfaceId` 那张 iframe 握手，返回 App 转交的端口。 */
export async function connectSurface(
  surfaceId: string,
  session: { readonly nonce: string; readonly generation: number },
): Promise<TestPort> {
  const frame = await waitFor(() => {
    const found = document.querySelector<HTMLIFrameElement>(
      `iframe[data-plugin-surface="${surfaceId}"]`,
    );
    if (found === null) {
      throw new Error('iframe 尚未挂载');
    }
    return found;
  });
  const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: {
        kind: 'topos.surface.connect',
        nonce: session.nonce,
        protocol: { major: 1, minor: 0 },
        surfaceId,
        generation: session.generation,
      },
    }),
  );
  const calls = post.mock.calls as unknown as readonly [unknown, unknown, TestPort[]][];
  const port = calls[0]?.[2]?.[0];
  if (port === undefined) {
    throw new Error('握手没有转交 MessagePort。');
  }
  return port;
}

/** 界面经端口请求收起承载它的那一层（ui-api 客户端在界面内按 Esc 时发的就是这一条）。 */
export async function requestDismiss(port: TestPort, requestId: string): Promise<void> {
  await act(async () => {
    port.postMessage({
      kind: 'topos.surface.request',
      requestId,
      capability: 'surface.dismiss',
      input: {},
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
