/**
 * 控制面的**握手凭证**这一层：页面拿的是一次性票据，不是长期令牌。
 *
 * 这几条守的是真正的连接面——`createTicketBook` 自己的用例只证明那本账算得对，
 * 证明不了「监听那一侧真的去查了这本账」。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { startListening, type ListeningHost } from '@/listen.js';
import { createTicketBook } from '@/ticket.js';
import { mintToken } from '@/token.js';

import { tempHome } from './support.js';

const listeners: ListeningHost[] = [];
const hosts: ToposHost[] = [];

afterEach(async () => {
  for (const item of listeners.splice(0)) {
    await item.close();
  }
  for (const host of hosts.splice(0)) {
    host.dispose();
  }
});

async function listen(tickets = createTicketBook()): Promise<ListeningHost> {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home });
  hosts.push(host);
  const listening = await startListening({ host, token: mintToken(), tickets });
  listeners.push(listening);
  return listening;
}

/** 连一次控制面，只回答"握手成不成"。 */
function connects(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => {
      ws.close();
      resolve(true);
    });
    ws.addEventListener('error', () => {
      resolve(false);
    });
  });
}

describe('页面用一次性票据握手', () => {
  it('一张票据建得起一条控制面连接', async () => {
    const tickets = createTicketBook();
    const listening = await listen(tickets);
    expect(await connects(`${listening.controlUrl}?token=${tickets.mint()}`)).toBe(true);
  });

  it('同一张票据建不起第二条连接', async () => {
    const tickets = createTicketBook();
    const listening = await listen(tickets);
    const ticket = tickets.mint();
    expect(await connects(`${listening.controlUrl}?token=${ticket}`)).toBe(true);
    expect(await connects(`${listening.controlUrl}?token=${ticket}`)).toBe(false);
  });

  it('控制面与 agent 面各要一张票：一张票只开一条通道', async () => {
    const tickets = createTicketBook();
    const listening = await listen(tickets);
    const ticket = tickets.mint();
    expect(await connects(`${listening.controlUrl}?token=${ticket}`)).toBe(true);
    expect(await connects(`${listening.agentUrl}?token=${ticket}`)).toBe(false);
    expect(await connects(`${listening.agentUrl}?token=${tickets.mint()}`)).toBe(true);
  });

  it('过期的票据握不了手', async () => {
    let clock = 0;
    const tickets = createTicketBook({ now: () => clock, ttlMs: 100 });
    const listening = await listen(tickets);
    const ticket = tickets.mint();
    clock += 100;
    expect(await connects(`${listening.controlUrl}?token=${ticket}`)).toBe(false);
  });

  it('长期令牌仍然握得了手——它是壳与开发服那条路的凭证，只是页面上没有了', async () => {
    const listening = await listen();
    expect(await connects(`${listening.controlUrl}?token=${listening.token}`)).toBe(true);
    // 而且它**不会**因为握了一次手就被当票据兑掉。
    expect(await connects(`${listening.controlUrl}?token=${listening.token}`)).toBe(true);
  });

  it('404 那条路不吃票据：一次走错路的请求不该烧掉一张票', async () => {
    const tickets = createTicketBook();
    const listening = await listen(tickets);
    const ticket = tickets.mint();
    const response = await fetch(`http://127.0.0.1:${listening.port}/nope?token=${ticket}`);
    expect(response.status).toBe(401);
    // 票还在。
    expect(await connects(`${listening.controlUrl}?token=${ticket}`)).toBe(true);
  });
});
