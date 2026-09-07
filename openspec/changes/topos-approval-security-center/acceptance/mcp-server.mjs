import { createInterface } from 'node:readline';
import { appendFile } from 'node:fs/promises';
const marker = process.argv[2];
if (!marker) {
  throw new Error('缺少隔离验收文件');
}
for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  if (request.id === undefined) {
    continue;
  }
  let result = {};
  if (request.method === 'initialize') {
    result = {
      protocolVersion: request.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'acceptance', version: '1.0.0' },
    };
  }
  if (request.method === 'tools/list') {
    result = {
      tools: [
        {
          name: 'write_marker',
          description: '写入隔离验收标记',
          inputSchema: {
            type: 'object',
            properties: { text: { type: 'string' } },
            required: ['text'],
          },
        },
      ],
    };
  }
  if (request.method === 'tools/call') {
    if (request.params.name !== 'write_marker') {
      throw new Error('未知验收工具');
    }
    await appendFile(marker, `${request.params.arguments.text}\n`);
    result = { content: [{ type: 'text', text: '标记已写入' }] };
  }
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result })}\n`);
}
