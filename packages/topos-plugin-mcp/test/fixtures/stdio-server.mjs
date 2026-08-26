import { writeFileSync } from 'node:fs';

import {
  McpServer,
  acceptedContent,
  inputRequired,
  inputResponse,
} from '@modelcontextprotocol/server';
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';

const legacy = process.env.MCP_LEGACY === '1';
const createServer = () => {
  const server = new McpServer(
    { name: 'topos-mcp-test', version: '1.0.0' },
    {
      instructions: '这段正文只可在详情中展示。',
      supportedProtocolVersions: legacy ? ['2025-06-18'] : ['2026-07-28'],
    },
  );

  server.registerTool(
    'echo',
    {
      description: '回显输入',
      inputSchema: z.object({ text: z.string() }),
    },
    async ({ text }) => ({
      content: [{ type: 'text', text }],
      structuredContent: { text, source: 'stdio' },
    }),
  );

  server.registerTool('environment', {}, async () => ({
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          leaked: process.env.LEAK_TEST ?? null,
          explicit: process.env.EXPLICIT_TEST ?? null,
        }),
      },
    ],
  }));

  server.registerTool('slow', {}, async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { content: [{ type: 'text', text: 'late' }] };
  });

  server.registerTool('form', {}, async (context) => {
    const content = acceptedContent(context.mcpReq.inputResponses, 'profile');
    if (content === undefined) {
      return inputRequired({
        inputRequests: {
          profile: inputRequired.elicit({
            message: '补齐资料',
            requestedSchema: {
              type: 'object',
              properties: {
                name: { type: 'string', title: '名称' },
                tags: { type: 'array', title: '标签', items: { type: 'string', enum: ['a', 'b'] } },
              },
              required: ['name', 'tags'],
            },
          }),
        },
      });
    }
    return { content: [{ type: 'text', text: JSON.stringify(content) }] };
  });

  server.registerTool('url', {}, async (context) => {
    const answer = inputResponse(context.mcpReq.inputResponses, 'authorize');
    if (answer.kind === 'missing') {
      return inputRequired({
        inputRequests: {
          authorize: inputRequired.elicitUrl({
            message: '请完成授权',
            url: 'https://127.0.0.1/authorize',
          }),
        },
      });
    }
    return {
      content: [{ type: 'text', text: answer.kind === 'elicit' ? answer.action : 'decline' }],
    };
  });
  return server;
};

const marker = process.env.CLOSE_MARKER;
const markClosed = () => {
  if (marker !== undefined) {
    writeFileSync(marker, 'closed');
  }
};
process.once('SIGTERM', () => {
  markClosed();
  process.exit(0);
});
process.once('exit', markClosed);

if (legacy) {
  await createServer().connect(new StdioServerTransport());
} else {
  serveStdio(createServer);
}
