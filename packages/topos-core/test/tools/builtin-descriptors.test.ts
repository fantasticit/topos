import { describe, expect, it } from 'vitest';
import { createDefaultTools, describeBuiltinTools, filterBuiltinTools } from '@/tools/index.js';
import { recordingSandbox, scriptedRunner } from '@/../test/tools/support.js';

describe('内置工具中性目录', () => {
  it('来自同一工厂对象，方言、可用性与禁用不影响扩展工具', () => {
    const tools = createDefaultTools({
      requiredEnforcement: 'full',
      runner: scriptedRunner().runner,
      searchRunner: scriptedRunner().runner,
      sandbox: recordingSandbox(),
      shellDialect: 'powershell',
      shell: ['pwsh', '-Command'],
    });
    const rows = describeBuiltinTools(tools);
    expect(rows.map((row) => row.key)).toEqual(tools.map((tool) => tool.name));
    const external = { ...tools[0]!, name: 'Other', owner: 'fixture' };
    const filtered = filterBuiltinTools([...tools, external], new Set(['Read', 'PowerShell']));
    expect(filtered.map((tool) => tool.name)).not.toContain('Read');
    expect(filtered.map((tool) => tool.name)).not.toContain('PowerShell');
    expect(filtered).toContain(external);
    expect(describeBuiltinTools([external])).toEqual([]);
  });
});
