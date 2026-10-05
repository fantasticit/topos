import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

function sourceOf(relative: string): string {
  return readFileSync(new URL(`../../src/${relative}`, import.meta.url), 'utf8');
}

describe('Context 专家可选工具的所有权', () => {
  it('core 不定义 Context 工具名或专家白名单特判', () => {
    const registry = sourceOf('tools/registry.ts');
    const toolsBarrel = sourceOf('tools/index.ts');
    const agent = sourceOf('composition/agent.ts');

    expect(registry).not.toMatch(/CONTEXT_TOOL_NAMES|ContextToolName|blob_read/u);
    expect(toolsBarrel).not.toMatch(/CONTEXT_TOOL_NAMES|ContextToolName/u);
    expect(agent).not.toMatch(/CONTEXT_TOOL_NAMES|blob_read/u);
  });
});
