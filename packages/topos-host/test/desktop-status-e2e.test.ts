import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { startListening, type ListeningHost } from '@/listen.js';
import { mintToken } from '@/token.js';
import { TOKEN_HEADER } from '@/types.js';

import { tempHome } from './support.js';

const listeners: ListeningHost[] = [];
const hosts: ToposHost[] = [];

afterEach(async () => {
  for (const listening of listeners.splice(0)) {
    await listening.close();
  }
  for (const host of hosts.splice(0)) {
    host.dispose();
  }
});

describe('桌面壳后台状态面', () => {
  it('用长期令牌读取任务快照与通知偏好，未鉴权时拒绝', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home });
    hosts.push(host);
    await host.createWorkspace('w1', 'w1');
    const session = await host.createSession(undefined, 'w1');
    const listening = await startListening({ host, token: mintToken() });
    listeners.push(listening);
    const url = `http://127.0.0.1:${listening.port}/desktop-status`;

    expect((await fetch(url)).status).toBe(401);
    const response = await fetch(url, { headers: { [TOKEN_HEADER]: listening.token } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      clientNotifications: true,
      sessions: [{ sessionId: session.sessionId, phase: 'idle' }],
    });
  });

  it('事件通道先发严格基线，随后逐条发送状态跃迁', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home });
    hosts.push(host);
    await host.createWorkspace('w1', 'w1');
    const session = await host.createSession('s1', 'w1');
    const listening = await startListening({ host, token: mintToken() });
    listeners.push(listening);
    const messages = await firstThreeMessages(
      `ws://127.0.0.1:${listening.port}/desktop-events?token=${listening.token}`,
      () => {
        host.emitStatus(session.sessionId, 'running');
        host.emitStatus(session.sessionId, 'idle');
      },
    );

    expect(messages[0]).toMatchObject({
      type: 'snapshot',
      clientNotifications: true,
      sessions: [{ sessionId: 's1', phase: 'idle' }],
    });
    expect(messages[1]).toMatchObject({ type: 'status', sessionId: 's1', phase: 'running' });
    expect(messages[2]).toMatchObject({ type: 'status', sessionId: 's1', phase: 'idle' });
  });
});

function firstThreeMessages(url: string, afterFirst: () => void): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const messages: unknown[] = [];
    const socket = new WebSocket(url);
    socket.addEventListener('message', (event) => {
      messages.push(JSON.parse(String(event.data)));
      if (messages.length === 1) {
        afterFirst();
      }
      if (messages.length === 3) {
        socket.close();
        resolve(messages);
      }
    });
    socket.addEventListener('error', reject);
  });
}
