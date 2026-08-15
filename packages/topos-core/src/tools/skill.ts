/**
 * `Skill`：按名加载技能正文（design D5）。
 *
 * 未知名走**返回值**通道而不是异常通道。这不是风格问题：抛出去的异常会在循环里
 * 被裹成一句泛化的「工具失败」，模型看不到自己拼错了名字，也看不到有哪些名字可选，
 * 于是它只会用同一个错名字再试一次。
 */
import type { SkillSource } from './ports.js';
import {
  stringField,
  toolFailure,
  type Tool,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

const SCHEMA: ToolInputSchema = {
  properties: { name: { description: '技能名。', type: 'string' } },
  required: ['name'],
  type: 'object',
};

export interface SkillToolOptions {
  readonly skills: SkillSource;
}

export function createSkillTool(options: SkillToolOptions): Tool {
  return {
    description: '按名加载一份技能正文，作为完成当前任务的操作指引。',
    inputSchema: SCHEMA,
    name: 'Skill',
    async execute(input: unknown): Promise<ToolResult> {
      const name = stringField(input, 'name');
      if (name === undefined || name === '') {
        return toolFailure('invalid-input', 'name 必须是非空字符串。');
      }

      const body = await options.skills.load(name);
      if (body === null) {
        const available = await options.skills.list();
        const hint =
          available.length === 0
            ? '当前没有已登记的技能。'
            : `可用的技能有：${available.join('、')}。`;
        return toolFailure('unknown-skill', `没有名为 ${name} 的技能。${hint}`);
      }

      // 技能正文原样返回，截断交给 `tools.post-execute` 上的溢出策略。
      return { ok: true, output: body };
    },
  };
}
