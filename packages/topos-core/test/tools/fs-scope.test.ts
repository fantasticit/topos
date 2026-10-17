/**
 * **`scope` 这一格按「有没有可写的运行时根」进出 schema**（design §1.1）。
 *
 * 此前它无条件在表上，而命令行那一侧从不开放运行时可写根：模型照着表填
 * `scope=runtime`，每一次都撞 `guardRuntimeWritePath` 的空表拒绝。字段摆在表上却永远
 * 填不通，等于描述与闸说的不是同一件事。做法照 `runInBackground` 那条样板——
 * 缺省一个都不接，不接的结果是字段不出现，而不是出现了却每次被拒。
 *
 * 断的是 **schema 的结构**（有没有这一格、枚举是什么、根有没有渲染进去），不是措辞。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createEditTool, createWriteTool } from '@/tools';

const HOME = path.resolve('/srv/topos-home');
const SCRATCH = path.join(HOME, 'desktop', 'scratch-a');

function propertiesOf(tool: { inputSchema: { properties?: Record<string, unknown> } }) {
  return tool.inputSchema.properties ?? {};
}

describe.each([
  ['Write', createWriteTool],
  ['Edit', createEditTool],
] as const)('%s 的 scope 一格', (_name, create) => {
  it('没有可写的运行时根时不进 schema，path 的说明也不再提 scope', () => {
    for (const tool of [create(), create({ runtimeWrite: { agentHome: HOME, roots: [] } })]) {
      const properties = propertiesOf(tool);

      expect(Object.keys(properties)).not.toContain('scope');
      expect(JSON.stringify(properties['path'])).not.toContain('scope');
      expect(tool.description).not.toContain('scope');
    }
  });

  it('有可写根时进 schema，枚举两种取值，且实际的根渲染进说明', () => {
    const tool = create({ runtimeWrite: { agentHome: HOME, roots: [SCRATCH] } });
    const properties = propertiesOf(tool);
    const scope = properties['scope'] as { enum: string[]; description: string };

    expect(scope.enum).toEqual(['workspace', 'runtime']);
    expect(scope.description).toContain(SCRATCH);
    expect(JSON.stringify(properties['path'])).toContain('scope');
    expect(tool.description).toContain('scope=runtime');
  });
});
