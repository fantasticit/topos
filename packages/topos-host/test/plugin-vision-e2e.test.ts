/**
 * 视觉插件**真的跑得起来**：真子进程、真 HTTP 端点、真协议。
 *
 * 这条不是单测的补充，是那份示例插件存在的意义——第三方要照着它写自己的插件，
 * 而"照着写"的前提是它本身经得起按协议跑一遍。判据落在**协议的三句话**上：
 * 入参经环境变量进去、结果是 stdout 上一行 JSON、日志行不干扰结果。
 */
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const PLUGIN_ENTRY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../plugins/vision/index.mjs',
);

/** 一张最小的合法 PNG 头：认格式只看前几个字节。 */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

const servers: Server[] = [];
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** 一个假的视觉端点：回一段固定的话，同时把收到的请求交出来供断言。 */
async function fakeEndpoint(reply: unknown, status = 200) {
  const seen: Array<Record<string, unknown>> = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += String(chunk);
    });
    request.on('end', () => {
      seen.push({ url: request.url, auth: request.headers.authorization, body: JSON.parse(body) });
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(reply));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as { port: number }).port;
  return { seen, baseUrl: `http://127.0.0.1:${String(port)}/v1` };
}

function workspaceWithImage(): string {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-vision-')));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(root, 'uploads', '截图.png'), PNG);
  return root;
}

/** 按协议跑一次：工具名进 argv，入参进环境变量，结果从 stdout 的最后一行 JSON 取。 */
function runPlugin(
  cwd: string,
  input: unknown,
  env: Record<string, string>,
): Promise<{ ok: boolean; output?: string; error?: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PLUGIN_ENTRY, '--topos-tool', 'image_describe'], {
      cwd,
      env: { PATH: process.env.PATH ?? '', TOPOS_TOOL_INPUT: JSON.stringify(input), ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.once('error', reject);
    child.once('close', () => {
      const line = stdout
        .split('\n')
        .map((one) => one.trim())
        .filter((one) => one.startsWith('{'))
        .at(-1);
      resolve(
        line === undefined ? { ok: false, error: `没有结果行：${stdout}` } : JSON.parse(line),
      );
    });
  });
}

describe('视觉插件端到端', () => {
  it('图发到端点，端点的回答原样成为工具输出', async () => {
    const endpoint = await fakeEndpoint({
      choices: [{ message: { content: '一张报错截图：ENOENT。' } }],
    });
    const root = workspaceWithImage();

    const reply = await runPlugin(
      root,
      { path: 'uploads/截图.png', question: '图里的报错是什么？' },
      {
        TOPOS_VISION_BASE_URL: endpoint.baseUrl,
        TOPOS_VISION_MODEL: 'qwen-vl',
        TOPOS_VISION_API_KEY: 'sk-test-key',
      },
    );

    expect([reply.ok, reply.output]).toEqual([true, '一张报错截图：ENOENT。']);
    const sent = endpoint.seen[0];
    expect(sent?.auth).toBe('Bearer sk-test-key');
    const content = (sent?.body as { messages: { content: Record<string, unknown>[] }[] })
      .messages[0]?.content;
    // 问题原样带下去；图按 data URL 带上。
    expect(content?.[0]).toEqual({ type: 'text', text: '图里的报错是什么？' });
    expect(
      String((content?.[1] as { image_url: { url: string } }).image_url.url).startsWith(
        'data:image/png;base64,',
      ),
    ).toBe(true);
  });

  it('没配端点时明说去哪儿配，不是一句"失败了"', async () => {
    const root = workspaceWithImage();

    const reply = await runPlugin(root, { path: 'uploads/截图.png' }, {});

    expect(reply.ok).toBe(false);
    expect(reply.error).toContain('设置');
  });

  it('工作区之外的路径进不来——第一道闸门在插件自己身上', async () => {
    const endpoint = await fakeEndpoint({ choices: [{ message: { content: '不该被看到' } }] });
    const root = workspaceWithImage();

    const reply = await runPlugin(
      root,
      { path: '../../etc/passwd' },
      { TOPOS_VISION_BASE_URL: endpoint.baseUrl, TOPOS_VISION_MODEL: 'm' },
    );

    expect(reply.ok).toBe(false);
    expect(endpoint.seen).toEqual([]);
  });

  it('端点回了个没有正文的壳也算失败——空串会让模型以为图里没东西', async () => {
    const endpoint = await fakeEndpoint({ choices: [{ message: {} }] });
    const root = workspaceWithImage();

    const reply = await runPlugin(
      root,
      { path: 'uploads/截图.png' },
      { TOPOS_VISION_BASE_URL: endpoint.baseUrl, TOPOS_VISION_MODEL: 'm' },
    );

    expect(reply.ok).toBe(false);
  });

  it('不是图片就不发出去', async () => {
    const endpoint = await fakeEndpoint({ choices: [{ message: { content: '不该被看到' } }] });
    const root = workspaceWithImage();
    fs.writeFileSync(path.join(root, 'uploads', '假的.png'), '这其实是文本');

    const reply = await runPlugin(
      root,
      { path: 'uploads/假的.png' },
      { TOPOS_VISION_BASE_URL: endpoint.baseUrl, TOPOS_VISION_MODEL: 'm' },
    );

    expect(reply.ok).toBe(false);
    expect(endpoint.seen).toEqual([]);
  });
});
