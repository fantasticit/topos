/**
 * 问题 5、6（消耗 Claude 额度，每次一轮）：claude-agent-sdk 0.3.333 的进程内 MCP 服务。
 *
 * 用法：node claude-01-sdk-mcp.mjs <allowed|not-allowed|strict>
 *   allowed      —— probe 放进 allowedTools，settingSources 缺省。预期：工具成功、canUseTool 不被调用。
 *   not-allowed  —— 不放进 allowedTools（对照）。预期：canUseTool 被调用一次。
 *   strict       —— allowed + strictMcpConfig: true。看 init 里的 MCP 服务清单是否只剩自己这一个。
 *
 * 其余选项照 Topos 的 claudeSessionOptions：用户机器上的 claude 可执行文件、claude_code 预设提示、
 * acceptEdits、permissionPrompts: 'host'、includePartialMessages。
 */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { REPO, ZOD, logger, show } from './lib.mjs';

const mode = process.argv[2] ?? 'allowed';
const pnpm = join(REPO, 'node_modules/.pnpm');
const sdkDir = readdirSync(pnpm).find((name) =>
  name.startsWith('@anthropic-ai+claude-agent-sdk@0.3.333_'),
);
const sdk = await import(
  pathToFileURL(join(pnpm, sdkDir, 'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs')).href
);
await import(pathToFileURL(ZOD).href);

const NAME = 'topos_probe';
const FULL = `mcp__${NAME}__probe`;
const log = logger(`claude-01-${mode}`);
const handlerCalls = [];
const canUseToolCalls = [];

const server = sdk.createSdkMcpServer({
  name: NAME,
  version: '0.0.1',
  // strict 档顺带验证 alwaysLoad：工具直接进提示，不必先经 ToolSearch 取回。
  ...(mode === 'strict' ? { alwaysLoad: true } : {}),
  tools: [
    sdk.tool('probe', 'Probe tool. Returns a fixed string.', {}, async (args, extra) => {
      handlerCalls.push({ args, extraKeys: Object.keys(extra ?? {}), meta: extra?._meta });
      return { content: [{ type: 'text', text: 'PROBE_OK tool=probe (in-process)' }] };
    }),
  ],
});
show('createSdkMcpServer 返回值', {
  type: server.type,
  name: server.name,
  keys: Object.keys(server),
  instance: server.instance?.constructor?.name,
});

// 与 Topos 的 providerEnvironment 同一条规则：不把宿主的 Claude 标记与凭证带进子进程。
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^(GIT_|TOPOS_|OPENAI_API_KEY$|ANTHROPIC_API_KEY$|ANTHROPIC_AUTH_TOKEN$|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$)/iu.test(
        key,
      ),
  ),
);

const messages = [];
const query = sdk.query({
  prompt: `调用 ${FULL} 工具一次（不带参数），然后只回复「完成」。`,
  options: {
    cwd: process.cwd(),
    pathToClaudeCodeExecutable:
      process.env.CLAUDE_BIN ?? execFileSync('which', ['claude'], { encoding: 'utf8' }).trim(),
    env,
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    permissionMode: 'acceptEdits',
    permissionPrompts: 'host',
    canUseTool: async (toolName, input, options) => {
      canUseToolCalls.push({
        toolName,
        input,
        mcpServer: options.mcpServer,
        decisionReason: options.decisionReason,
        title: options.title,
      });
      return { behavior: 'allow', updatedInput: input };
    },
    includePartialMessages: true,
    maxTurns: 3,
    mcpServers: { [NAME]: server },
    ...(mode === 'not-allowed' ? {} : { allowedTools: [FULL] }),
    ...(mode === 'strict' ? { strictMcpConfig: true } : {}),
  },
});

const timer = setTimeout(() => void query.interrupt().catch(() => undefined), 150000);
try {
  for await (const message of query) {
    messages.push(message);
    log.write(message);
  }
} catch (error) {
  show('query 抛错', String(error?.stack ?? error).slice(0, 1500));
} finally {
  clearTimeout(timer);
}

const init = messages.find((m) => m.type === 'system' && m.subtype === 'init');
show('init（system）', {
  claude_code_version: init?.claude_code_version,
  model: init?.model,
  permissionMode: init?.permissionMode,
  mcp_servers: init?.mcp_servers,
  mcpTools: (init?.tools ?? []).filter((name) => name.startsWith('mcp__')).length,
  probeToolListed: (init?.tools ?? []).includes(FULL),
  mcpToolPrefixes: [
    ...new Set(
      (init?.tools ?? [])
        .filter((name) => name.startsWith('mcp__'))
        .map((name) => name.split('__').slice(0, 2).join('__')),
    ),
  ],
});
const blocks = messages
  .filter((m) => m.type === 'assistant')
  .flatMap((m) => m.message.content)
  .filter((block) => block.type === 'tool_use');
show('assistant 的 tool_use 块', blocks);
show(
  'user 的 tool_result 块',
  messages
    .filter((m) => m.type === 'user')
    .flatMap((m) => (Array.isArray(m.message.content) ? m.message.content : []))
    .filter((block) => block.type === 'tool_result'),
);
show(
  'stream_event 里 tool_use 的 content_block_start',
  messages
    .filter((m) => m.type === 'stream_event' && m.event.type === 'content_block_start')
    .map((m) => m.event.content_block)
    .filter((block) => block.type === 'tool_use'),
);
show('进程内 handler 被调用', handlerCalls);
show('canUseTool 被调用', canUseToolCalls);
const result = messages.find((m) => m.type === 'result');
show('result', {
  subtype: result?.subtype,
  is_error: result?.is_error,
  num_turns: result?.num_turns,
  result: result?.result,
  permission_denials: result?.permission_denials,
});
show(
  '消息类型计数',
  Object.fromEntries(
    [...new Set(messages.map((m) => `${m.type}${m.subtype ? `/${m.subtype}` : ''}`))].map((key) => [
      key,
      messages.filter((m) => `${m.type}${m.subtype ? `/${m.subtype}` : ''}` === key).length,
    ]),
  ),
);
