import { createServer } from 'node:http';
import { mkdir, mkdtemp, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, '../../../..');
export async function listen(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    port: server.address().port,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

function sse(delta, reason) {
  const base = {
    id: 'chatcmpl-acceptance',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'acceptance-model',
  };
  return `${[
    { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: reason }] },
    { ...base, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } },
  ]
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join('')}data: [DONE]\n\n`;
}

async function preparePlugin(home) {
  const pluginRoot = path.join(home, 'plugins', 'acceptance-network');
  await mkdir(pluginRoot, { recursive: true });
  await copyFile(path.join(here, 'network-plugin.mjs'), path.join(pluginRoot, 'index.mjs'));
  await writeFile(
    path.join(pluginRoot, 'package.json'),
    JSON.stringify({
      name: 'acceptance-network',
      version: '1.0.0',
      type: 'module',
      toposKernel: { entry: 'index.mjs', registers: { tools: ['acceptance_fetch'] } },
    }),
  );
}

export async function fixtures() {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-real-acceptance-'));
  const home = path.join(root, 'home');
  const homedir = path.join(root, 'homedir');
  const workspace = path.join(root, 'workspace');
  const outside = path.join(root, 'outside');
  for (const dir of [home, homedir, workspace, outside]) {
    await mkdir(dir);
  }
  const networkCalls = [];
  const network = await listen(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }
    networkCalls.push({
      method: request.method,
      url: request.url,
      body: Buffer.concat(chunks).toString(),
    });
    response.writeHead(200, { 'content-type': 'text/plain' }).end('验收网络响应');
  });
  const cases = new Map();
  const modelCalls = [];
  const model = await listen(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) {
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const messages = body.messages ?? [];
      const lastUser = messages.findLastIndex((message) => message.role === 'user');
      const text = JSON.stringify(messages[lastUser]?.content);
      const key = [...cases.keys()]
        .toSorted((left, right) => right.length - left.length)
        .find((id) => text?.includes(id));
      const selected = cases.get(key);
      modelCalls.push({ key, tools: body.tools?.map((tool) => tool.function.name) });
      const completed = messages.slice(lastUser + 1).some((message) => message.role === 'tool');
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(
        selected && !completed
          ? sse(
              {
                role: 'assistant',
                tool_calls: [
                  {
                    index: 0,
                    id: `call-${key}`,
                    type: 'function',
                    function: { name: selected.tool, arguments: JSON.stringify(selected.input) },
                  },
                ],
              },
              'tool_calls',
            )
          : sse({ role: 'assistant', content: '验收工具结果已记录。' }, 'stop'),
      );
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });
  await preparePlugin(home);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(TOPOS_|OPENAI_|ANTHROPIC_)/i.test(key)),
  );
  Object.assign(env, {
    TOPOS_HOME: home,
    TOPOS_WORKSPACE: 'acceptance',
    TOPOS_MODEL_BASE_URL: `http://127.0.0.1:${model.port}/v1`,
    TOPOS_MODEL_API_KEY: 'acceptance-local-key',
    TOPOS_MODEL: 'acceptance-model',
    TOPOS_MODEL_FILL_USAGE: 'cacheReadTokens,cacheWriteTokens',
    TOPOS_SANDBOX_MODE: 'danger-full-access',
    USERPROFILE: homedir,
    HOME: homedir,
  });
  return {
    root,
    home,
    homedir,
    workspace,
    outside,
    network,
    networkCalls,
    model,
    modelCalls,
    cases,
    env,
    close: async () => {
      await model.close();
      await network.close();
    },
  };
}
