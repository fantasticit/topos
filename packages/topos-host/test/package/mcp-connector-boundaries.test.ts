import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
it('通用控制面与客户端工厂不识别具体平台，平台依赖仅由组合根装配', () => {
  for (const file of [
    'mcp-rpc.ts',
    'connectors/managed-tools.ts',
    'mcp-connectors/setup-rpc.ts',
    'mcp-connectors/state.ts',
  ]) {
    const source = readFileSync(
      fileURLToPath(new URL(`../../src/${file}`, import.meta.url)),
      'utf8',
    );
    expect(source).not.toMatch(/feishu|notion|tencent-meeting|netease-mail|github|canva/u);
  }
});
