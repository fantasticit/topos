/**
 * 来源连接状态由宿主的最小生成探测驱动并持久化：模型列表里的 `connection` 就是它。
 * 判据落在「端点真的收到了一次生成请求」与「列表读出的状态」上。
 */
import { createServer, type IncomingMessage } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { withHost } from './support.js';

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

async function rpc(host: Parameters<typeof dispatchControl>[0], method: string, params = {}) {
  const response = (await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params })) as {
    result?: unknown;
    error?: unknown;
  };
  if (response.error !== undefined) {
    throw new Error(JSON.stringify(response.error));
  }
  return response.result;
}

/**
 * 只认一个密钥的端点：对它的生成请求给 1 个词元，`quotaKey` 回 402 余额不足，其它密钥一律 401。
 * `bearer` 为真时只认 `Authorization: Bearer`，否则只认 `x-api-key`。
 */
async function endpoint(
  acceptedKey: string,
  options: { bearer?: boolean; quotaKey?: string } = {},
) {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer((request: IncomingMessage, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      bodies.push({ url: request.url, ...(JSON.parse(raw || '{}') as Record<string, unknown>) });
      const presented = options.bearer
        ? request.headers.authorization?.replace(/^Bearer /u, '')
        : request.headers['x-api-key'];
      if (options.quotaKey !== undefined && presented === options.quotaKey) {
        response.writeHead(402, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({ type: 'error', error: { type: 'billing_error', message: 'x' } }),
        );
        return;
      }
      if (presented !== acceptedKey) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'x' } }),
        );
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          id: 'msg_1',
          content: [{ type: 'text', text: '好' }],
          stop_reason: 'max_tokens',
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('测试服务没有端口');
  }
  return { baseUrl: `http://127.0.0.1:${String(address.port)}`, bodies };
}

async function channelOf(host: Parameters<typeof dispatchControl>[0], id: string) {
  const listed = (await rpc(host, 'model.list')) as {
    channels: { id: string; connection?: { status: string; category?: string } }[];
  };
  return listed.channels.find((one) => one.id === id);
}

describe('来源连接状态', () => {
  it('探测发一次真实生成；结果持久化进模型列表，改过密钥后旧结论作废', async () => {
    const server = await endpoint('good-key');
    await withHost(async (host) => {
      const { id } = (await rpc(host, 'model.channel.upsert', {
        displayName: '探测样本',
        providerId: 'custom',
        protocol: 'anthropic-messages',
        baseUrl: server.baseUrl,
        auth: 'bearer',
        apiKey: 'good-key',
      })) as { id: string };
      expect((await channelOf(host, id))?.connection).toBeUndefined();

      await expect(
        rpc(host, 'model.channel.verify', { channelId: id, remoteModelId: 'm' }),
      ).resolves.toMatchObject({ status: 'connected' });
      expect(server.bodies).toEqual([
        expect.objectContaining({ url: '/v1/messages', model: 'm', max_tokens: 1 }),
      ]);
      expect((await channelOf(host, id))?.connection).toMatchObject({ status: 'connected' });

      await rpc(host, 'model.channel.upsert', {
        id,
        displayName: '探测样本',
        providerId: 'custom',
        protocol: 'anthropic-messages',
        baseUrl: server.baseUrl,
        auth: 'bearer',
        apiKey: 'bad-key',
      });
      expect((await channelOf(host, id))?.connection).toBeUndefined();

      await expect(
        rpc(host, 'model.channel.verify', { channelId: id, remoteModelId: 'm' }),
      ).resolves.toMatchObject({ status: 'failed', category: 'auth' });
      expect((await channelOf(host, id))?.connection).toMatchObject({
        status: 'failed',
        category: 'auth',
      });
    });
  });

  it('来源声明凭证走 Authorization 时探测带 Bearer，端点只认 Bearer 也能连上', async () => {
    const server = await endpoint('token', { bearer: true });
    await withHost(async (host) => {
      const { id } = (await rpc(host, 'model.channel.upsert', {
        displayName: '令牌来源',
        protocol: 'anthropic-messages',
        baseUrl: server.baseUrl,
        auth: 'bearer',
        credentialHeader: 'authorization',
        apiKey: 'token',
      })) as { id: string };

      await expect(
        rpc(host, 'model.channel.verify', { channelId: id, remoteModelId: 'm' }),
      ).resolves.toMatchObject({ status: 'connected' });
    });
  });

  it('OpenAI 形状的来源不接受凭证请求头声明', async () => {
    await withHost(async (host) => {
      await expect(
        rpc(host, 'model.channel.upsert', {
          displayName: '错配',
          protocol: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:9/v1',
          auth: 'bearer',
          credentialHeader: 'authorization',
          apiKey: 'k',
        }),
      ).rejects.toThrow();
    });
  });
});

describe('添加前的连接探测', () => {
  const draft = (baseUrl: string, apiKey: string) => ({
    protocol: 'anthropic-messages',
    baseUrl,
    auth: 'bearer',
    apiKey,
    remoteModelId: 'm',
  });

  it('按密钥给出通过、鉴权失败与额度不足三种结论，且一律不落盘', async () => {
    const server = await endpoint('good', { quotaKey: 'poor' });
    await withHost(async (host) => {
      await expect(
        rpc(host, 'model.channel.probe', draft(server.baseUrl, 'good')),
      ).resolves.toMatchObject({ status: 'connected' });
      await expect(
        rpc(host, 'model.channel.probe', draft(server.baseUrl, 'bad')),
      ).resolves.toMatchObject({ status: 'failed', category: 'auth' });
      await expect(
        rpc(host, 'model.channel.probe', draft(server.baseUrl, 'poor')),
      ).resolves.toMatchObject({ status: 'failed', category: 'quota-exhausted' });
      expect(server.bodies).toHaveLength(3);
      expect(((await rpc(host, 'model.list')) as { channels: unknown[] }).channels).toEqual([]);
    });
  });

  it('地址连不上时给出网络类结论', async () => {
    await withHost(async (host) => {
      await expect(
        rpc(host, 'model.channel.probe', draft('http://127.0.0.1:9', 'good')),
      ).resolves.toMatchObject({ status: 'failed', category: 'network' });
    });
  });

  it('没指定模型时先读目录；目录就拒绝了密钥则直接给鉴权失败，不再发生成', async () => {
    const server = await endpoint('good');
    await withHost(async (host) => {
      const withoutModel = { ...draft(server.baseUrl, 'bad'), remoteModelId: undefined };
      await expect(rpc(host, 'model.channel.probe', withoutModel)).resolves.toMatchObject({
        status: 'failed',
        category: 'auth',
      });
      expect(server.bodies).toEqual([expect.objectContaining({ url: '/v1/models' })]);
    });
  });
});
