/**
 * 远程 MCP 的 OAuth 授权（U31 / X7b）：从控制面真实入口走完「连接撞上授权要求 → 浏览器授权 →
 * 令牌落盘 → 连接带令牌」，并逐条核对安全判据：state 不一致的回调不换令牌、回调只认本机、
 * 令牌绑定服务地址、刷新失败作废令牌、令牌不进输出与清单。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mcpControl } from '@/control.js';
import { readMcpConfig } from '@/manage.js';
import { mcpOAuthCallbackOutcome } from '@/oauth-callback.js';
import { McpOAuthFlows, type McpOAuthView } from '@/oauth-flow.js';
import type { McpHttpServerConfig } from '@/types.js';
import { mcpControlIntegrationRoot } from '@/user-scope.js';

import {
  completeInBrowser,
  startOAuthMcpServer,
  type OAuthMcpServer,
} from './fixtures/oauth-mcp-server.js';

const opened: Array<{ runtime: ProcessContext; home: string }> = [];
const remotes: OAuthMcpServer[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(remotes.splice(0).map((remote) => remote.close()));
  for (const entry of opened.splice(0)) {
    entry.runtime.dispose();
    await rm(entry.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

async function contextOf(): Promise<PluginControlContext> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-oauth-'));
  const runtime = createProcessContext({ home, homedir: home });
  opened.push({ runtime, home });
  return {
    home,
    runtime,
    userId: 'local',
    workspaceId: 'workspace',
    workspace: { rootOf: async () => home } as never,
    capabilities: { isEnabled: async () => true },
  };
}

async function remote(): Promise<OAuthMcpServer> {
  const server = await startOAuthMcpServer();
  remotes.push(server);
  return server;
}

const call = <T>(context: PluginControlContext, method: string, params = {}) =>
  mcpControl.handle(context, method, params) as Promise<T>;

async function configured(server: OAuthMcpServer): Promise<PluginControlContext> {
  const context = await contextOf();
  await call(context, 'mcp.import', {
    document: { mcpServers: { linear: { type: 'sse', url: server.url } } },
  });
  return context;
}

async function settled(context: PluginControlContext): Promise<McpOAuthView> {
  for (let tick = 0; tick < 250; tick += 1) {
    const view = await call<McpOAuthView>(context, 'mcp.oauth-status', { id: 'linear' });
    if (view.phase !== 'waiting') {
      return view;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('授权一直停在等待中');
}

async function authorized(server: OAuthMcpServer): Promise<PluginControlContext> {
  const context = await configured(server);
  const started = await call<McpOAuthView>(context, 'mcp.oauth-authorize', { id: 'linear' });
  expect(await completeInBrowser(started.url!)).toBe(200);
  expect(await settled(context)).toEqual({ phase: 'authorized' });
  return context;
}

async function storedRecord(context: PluginControlContext): Promise<Record<string, unknown>> {
  const raw = await context.runtime!.docs.read(
    path.join(mcpControlIntegrationRoot(context), 'mcp-oauth.json'),
  );
  return (JSON.parse(raw ?? '{"servers":{}}') as { servers: Record<string, unknown> }).servers;
}

const testOf = (context: PluginControlContext) =>
  call<{ ok: boolean; diagnostics: { message: string }[] }>(context, 'mcp.test', { id: 'linear' });

describe('远程 MCP 的 OAuth 授权', () => {
  it('连接撞上授权要求记为需要授权；浏览器授权后连接带上令牌，令牌不出现在输出与清单里', async () => {
    const output: string[] = [];
    const capture = (chunk: unknown) => {
      output.push(String(chunk));
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture);
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void capture(args.join(' ')));
    }
    const server = await remote();
    const context = await configured(server);

    expect((await testOf(context)).ok).toBe(false);
    // 连接路径不做动态注册：只有用户点了授权才注册。
    expect(server.registrations).toBe(0);
    expect(await call(context, 'mcp.list')).toMatchObject({ oauth: { linear: 'required' } });

    const started = await call<McpOAuthView>(context, 'mcp.oauth-authorize', { id: 'linear' });
    expect(started.phase).toBe('waiting');
    const authorizationUrl = new URL(started.url!);
    expect(authorizationUrl.origin + authorizationUrl.pathname).toBe(`${server.base}/authorize`);
    expect(authorizationUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(await completeInBrowser(started.url!)).toBe(200);
    expect(await settled(context)).toEqual({ phase: 'authorized' });

    expect((await testOf(context)).ok).toBe(true);
    expect(server.authorizations).toContain('Bearer access-1');
    const listing = JSON.stringify(await call(context, 'mcp.list'));
    expect(listing).toContain('"linear":"authorized"');
    for (const secret of ['access-1', 'refresh-1', 'code-1']) {
      expect(listing).not.toContain(secret);
      expect(output.join('\n')).not.toContain(secret);
    }
  });

  it('state 不一致的回调被拒绝、不换令牌，授权继续等待合格的回调', async () => {
    const server = await remote();
    const context = await configured(server);
    const started = await call<McpOAuthView>(context, 'mcp.oauth-authorize', { id: 'linear' });
    const redirect = new URL(new URL(started.url!).searchParams.get('redirect_uri')!);
    expect(redirect.hostname).toBe('127.0.0.1');

    for (const forged of ['?code=code-1&state=forged', '?code=code-1']) {
      const response = await fetch(`${redirect.href}${forged}`);
      expect(response.status).toBe(400);
    }
    expect(server.grants).toEqual([]);
    expect(await call(context, 'mcp.oauth-status', { id: 'linear' })).toMatchObject({
      phase: 'waiting',
    });

    expect(await completeInBrowser(started.url!)).toBe(200);
    expect(await settled(context)).toEqual({ phase: 'authorized' });
    expect(server.grants).toEqual(['authorization_code']);
  });

  it('回调只认本机回环地址，其余来源一律拒绝', () => {
    const request = { method: 'GET', url: '/callback?state=s&code=c' };
    expect(mcpOAuthCallbackOutcome({ ...request, remoteAddress: '192.168.1.5' }, 's')).toEqual({
      kind: 'reject',
      status: 403,
    });
    expect(mcpOAuthCallbackOutcome({ ...request, remoteAddress: undefined }, 's')).toEqual({
      kind: 'reject',
      status: 403,
    });
    for (const loopback of ['127.0.0.1', '::ffff:127.0.0.1', '::1']) {
      expect(mcpOAuthCallbackOutcome({ ...request, remoteAddress: loopback }, 's')).toMatchObject({
        kind: 'accept',
        result: { kind: 'code', code: 'c' },
      });
    }
  });

  it('令牌绑定服务地址：改了地址的服务器拿不到旧令牌', async () => {
    const first = await remote();
    const second = await remote();
    const context = await authorized(first);
    await call(context, 'mcp.upsert', {
      server: {
        id: 'linear',
        name: 'linear',
        toolApproval: 'ask',
        transport: 'streamable-http',
        url: second.url,
      },
    });

    expect(await call(context, 'mcp.oauth-status', { id: 'linear' })).toEqual({ phase: 'none' });
    expect((await testOf(context)).ok).toBe(false);
    expect(second.authorizations.some((value) => value?.includes('access-'))).toBe(false);
    expect(await call(context, 'mcp.oauth-status', { id: 'linear' })).toEqual({
      phase: 'required',
    });
  });

  it('访问令牌失效时自动用刷新令牌换新，连接照常通过', async () => {
    const server = await remote();
    const context = await authorized(server);
    server.validTokens.delete('access-1');

    expect((await testOf(context)).ok).toBe(true);
    expect(server.grants).toEqual(['authorization_code', 'refresh_token']);
    expect(server.authorizations).toContain('Bearer access-2');
    expect(await call(context, 'mcp.oauth-status', { id: 'linear' })).toEqual({
      phase: 'authorized',
    });
  });

  it('刷新失败：令牌作废，状态回到已过期，需要重新授权', async () => {
    const server = await remote();
    const context = await authorized(server);
    server.validTokens.delete('access-1');
    server.refreshFails = true;

    expect((await testOf(context)).ok).toBe(false);
    expect(await call(context, 'mcp.oauth-status', { id: 'linear' })).toEqual({
      phase: 'expired',
    });
    expect((await storedRecord(context)).linear).not.toHaveProperty('tokens');
  });

  it('服务拒绝授权：失败并带回服务原文，可重新授权', async () => {
    const server = await remote();
    server.deny = true;
    const context = await configured(server);
    const started = await call<McpOAuthView>(context, 'mcp.oauth-authorize', { id: 'linear' });
    expect(await completeInBrowser(started.url!)).toBe(200);

    expect(await settled(context)).toEqual({ phase: 'failed', detail: 'user denied' });
    expect(server.grants).toEqual([]);
  });

  it('撤销授权删掉令牌，之后的连接不再带它', async () => {
    const server = await remote();
    const context = await authorized(server);

    expect(await call(context, 'mcp.oauth-revoke', { id: 'linear' })).toEqual({
      phase: 'required',
    });
    expect((await storedRecord(context)).linear).not.toHaveProperty('tokens');
    const before = server.authorizations.length;
    expect((await testOf(context)).ok).toBe(false);
    expect(server.authorizations.slice(before)).not.toContain('Bearer access-1');
  });

  it('删除服务器连同授权记录一起删除', async () => {
    const server = await remote();
    const context = await authorized(server);
    await call(context, 'mcp.remove', { id: 'linear' });
    expect(await storedRecord(context)).toEqual({});
  });

  it('取消等待：回到需要授权，回调端口随即关闭', async () => {
    const server = await remote();
    const context = await configured(server);
    const started = await call<McpOAuthView>(context, 'mcp.oauth-authorize', { id: 'linear' });

    expect(await call(context, 'mcp.oauth-cancel', { id: 'linear' })).toEqual({
      phase: 'required',
    });
    await expect(completeInBrowser(started.url!)).rejects.toThrow();
    expect(server.grants).toEqual([]);
  });

  it('等待超时：回到需要授权', async () => {
    const server = await remote();
    const context = await configured(server);
    const config = await readMcpConfig(context.runtime!.docs);
    const linear = config.servers[0] as McpHttpServerConfig;
    const flows = new McpOAuthFlows(
      { docs: context.runtime!.docs, root: mcpControlIntegrationRoot(context) },
      30,
    );

    expect((await flows.authorize(linear)).phase).toBe('waiting');
    let view = await flows.status(linear);
    for (let tick = 0; tick < 250 && view.phase === 'waiting'; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      view = await flows.status(linear);
    }
    expect(view).toEqual({ phase: 'required' });
  });
});
