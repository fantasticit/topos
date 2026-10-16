// tasks §4.9 的测量脚本：49 件工具、每件描述 4,096 字符、三个入参的假服务器，
// 比较 eager 与 deferred 两种形态下模型请求里工具定义的总字符数。
// 先构建 @topos/plugin-mcp 的 dist，再在仓库根运行：
//   node openspec/changes/topos-prompt-hygiene-and-web-access/assets/mcp-tool-budget.mjs
import { openMcpRuntime } from '../../../../packages/topos-plugin-mcp/dist/index.js';

const TOOL_COUNT = 49;
const DESCRIPTION_CHARS = 4096;
const INTRO = '页面与数据库操作。';

function remoteTools() {
  return Array.from({ length: TOOL_COUNT }, (_, index) => ({
    name: `API-tool-${String(index).padStart(2, '0')}`,
    description: `${INTRO}${'说明'.repeat((DESCRIPTION_CHARS - INTRO.length) / 2)}`,
    inputSchema: {
      type: 'object',
      properties: {
        page_id: { type: 'string', description: '页面标识' },
        filter: { type: 'object', additionalProperties: true, description: '筛选条件' },
        page_size: { type: 'integer', description: '每页数量' },
      },
      required: ['page_id'],
    },
  }));
}

const session = {
  instructions: undefined,
  protocolVersion: '2026-07-28',
  listTools: async () => remoteTools(),
  callTool: async () => ({ content: [] }),
  close: async () => undefined,
};
const base = {
  id: 'notion',
  name: 'Notion',
  enabled: true,
  toolApproval: 'ask',
  transport: 'stdio',
  command: 'notion',
};

const definitionOf = (tool) => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.inputSchema,
});

for (const toolLoading of ['eager', 'deferred']) {
  const runtime = await openMcpRuntime(
    { version: 1, servers: [{ ...base, toolLoading }] },
    { workspaceRoot: process.cwd(), clientFactory: async () => session },
  );
  const definitions = runtime.tools.map(definitionOf);
  const chars = definitions.reduce((sum, item) => sum + JSON.stringify(item).length, 0);
  const bytes = Buffer.byteLength(JSON.stringify(definitions), 'utf8');
  process.stdout.write(
    `${toolLoading}: tools=${String(runtime.tools.length)} chars=${String(chars)} utf8Bytes=${String(bytes)} firstDescriptionChars=${String(runtime.tools[0].description.length)}\n`,
  );
  await runtime.close();
}
