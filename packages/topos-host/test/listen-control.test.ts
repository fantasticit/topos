import { existsSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';
import { daemonReadyLine, startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { openWorkspace, provisionModel, tempHome, withHost } from './support.js';

const listeners: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const item of listeners.splice(0)) {
    await item.close();
  }
});

describe('回环绑定与凭证', () => {
  it('宿主启动后控制面与 agent 通道未绑定非回环地址', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home });
    const listening = await startListening({ host, token: mintToken() });
    listeners.push(listening);
    expect([
      listening.address === '127.0.0.1' || listening.address === '::1',
      listening.port > 0,
    ]).toEqual([true, true]);
    host.dispose();
  });

  it('无凭证的连接被拒绝', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home });
    const token = mintToken();
    const listening = await startListening({ host, token });
    listeners.push(listening);
    const anonymous = await fetch(`http://127.0.0.1:${listening.port}/control`);
    const wrongToken = await fetch(`http://127.0.0.1:${listening.port}/control`, {
      headers: { 'x-topos-token': 'wrong' },
    });
    expect([anonymous.status, wrongToken.status]).toEqual([401, 401]);
    const deniedWs = await new Promise<number>((resolve) => {
      const ws = new WebSocket(listening.controlUrl);
      ws.addEventListener('open', () => {
        ws.close();
        resolve(1);
      });
      ws.addEventListener('error', () => {
        resolve(0);
      });
    });
    expect(deniedWs).toBe(0);
    const grantedHttp = await fetch(`http://127.0.0.1:${listening.port}/nope`, {
      headers: { 'x-topos-token': token },
    });
    expect(grantedHttp.status).toBe(404);
    const granted = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${listening.controlUrl}?token=${token}`);
      ws.addEventListener('open', () => {
        ws.close();
        resolve(1);
      });
      ws.addEventListener('error', () => {
        resolve(0);
      });
    });
    expect(granted).toBe(1);
    const listed = await new Promise<boolean>((resolve, reject) => {
      const ws = new WebSocket(`${listening.controlUrl}?token=${token}`);
      ws.addEventListener('error', () => {
        reject(new Error('control ws'));
      });
      ws.addEventListener('open', () => {
        ws.send('not-json');
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'workspace.list' }));
      });
      ws.addEventListener('message', (event) => {
        const body = JSON.parse(String(event.data)) as { result?: unknown; error?: unknown };
        ws.close();
        resolve('result' in body || 'error' in body);
      });
    });
    expect(listed).toBe(true);
    const deniedPath = await new Promise<number>((resolve) => {
      const ws = new WebSocket(
        `${listening.controlUrl.replace('/control', '/nope')}?token=${token}`,
      );
      ws.addEventListener('open', () => {
        ws.close();
        resolve(1);
      });
      ws.addEventListener('error', () => {
        resolve(0);
      });
    });
    expect(deniedPath).toBe(0);
    host.dispose();
  });

  it('agent 通道 attach 后可收到 status', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home });
    const token = mintToken();
    const listening = await startListening({ host, token });
    listeners.push(listening);
    await openWorkspace(host);
    await host.createSession('live', 'w1');
    const phase = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`${listening.agentUrl}?token=${token}`);
      ws.addEventListener('error', () => {
        reject(new Error('agent ws'));
      });
      ws.addEventListener('open', () => {
        ws.send('not-json');
        ws.send(JSON.stringify({ type: 'attach', sessionId: 'live' }));
      });
      ws.addEventListener('message', (event) => {
        const body = JSON.parse(String(event.data)) as { type?: string; phase?: string };
        if (body.type === 'status' && body.phase !== undefined) {
          ws.send(JSON.stringify({ type: 'detach', sessionId: 'live' }));
          ws.close();
          resolve(body.phase);
        }
      });
    });
    expect(phase).toBe('idle');
    host.dispose();
  });

  /**
   * **就绪通知一个凭证都不带。**
   *
   * 这条用例从前叫「一次性 token 经 stdout 交给父进程，不落盘」——那条通道成立的前提
   * 就是"壳 spawn 了它"。daemon 化之后本进程多半由 launchd / systemd 拉起，而它们对
   * stdout 的处置是重定向进一份日志文件；把控制面的长期令牌打在那里，等于让它明文
   * 长期躺在一个没人管权限也没人轮转的文件里。凭证改走盘上那份 0600 的一次性引导凭据
   * （`daemon-endpoint.ts` + `bootstrap-credential.ts`），stdout 上只剩"起来了，端口是这个"。
   */
  it('stdout 上那行就绪通知不带令牌，令牌也不落在数据根的裸文件里', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home });
    const token = mintToken();
    const listening = await startListening({ host, token });
    listeners.push(listening);
    const line = daemonReadyLine(listening);
    const ready = JSON.parse(line) as { port: number };
    expect([ready.port, line.includes(token), existsSync(path.join(home, 'token'))]).toEqual([
      listening.port,
      false,
      false,
    ]);
    host.dispose();
  });
});

describe('控制面与 agent 序号分离', () => {
  it('workspace.list/create/select 不产生 agent 协议帧、不改进行中 run 的 seq', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const session = await host.createSession('s1', 'w1');
      host.sessions.rememberFrame(session.sessionId, 2, { seq: 2, kind: 'event' });
      const before = host.currentSeq(session.sessionId);
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'workspace.list',
      });
      const created = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'workspace.create',
        params: { workspaceId: 'w2', name: 'two' },
      });
      const selected = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'workspace.select',
        params: { workspaceId: 'w2' },
      });
      expect([
        'result' in listed,
        'result' in created,
        'result' in selected,
        host.currentSeq(session.sessionId),
      ]).toEqual([true, true, true, before]);
    });
  });
});
