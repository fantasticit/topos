import { once } from 'node:events';
import net from 'node:net';

import { describe, expect, it } from 'vitest';

import { portListening } from '../scripts/ensure-app-dev.mjs';

describe('前端 dev 端口', () => {
  it('本机端口有人听才算可复用', async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as net.AddressInfo;
    expect(await portListening(port)).toBe(true);
    server.close();
    await once(server, 'close');
    expect(await portListening(port)).toBe(false);
  });
});
