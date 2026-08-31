import { describe, expect, it } from 'vitest';
import { skillStatistics } from '@/statistics';
import { SKILL_TOOL_NAME } from '@/tool';
import { assistantMessage, log, toolCall, toolResult } from '@/../test/support/log-fixture';
describe('技能统计投影', () => {
  it('逐次计数，未指名的目录查询不算技能调用', () => {
    expect(
      skillStatistics(
        log(
          assistantMessage({
            toolCalls: [
              toolCall('1', SKILL_TOOL_NAME, { name: 'alpha' }),
              toolCall('2', SKILL_TOOL_NAME, { name: 'alpha' }),
              toolCall('3', SKILL_TOOL_NAME, { name: 'beta' }),
              toolCall('4', SKILL_TOOL_NAME, { name: '' }),
              toolCall('5', SKILL_TOOL_NAME, { name: 1 }),
            ],
          }),
          toolResult({ callId: '1', name: SKILL_TOOL_NAME }),
        ),
      ),
    ).toEqual({ invocations: { alpha: 2, beta: 1 } });
  });
  it('其他工具、空入参和非对象入参不记技能统计', () => {
    expect(
      skillStatistics(
        log(
          assistantMessage({
            toolCalls: [
              toolCall('1', 'Read', { name: 'alpha' }),
              toolCall('2', SKILL_TOOL_NAME),
              toolCall('3', SKILL_TOOL_NAME, null),
              toolCall('4', SKILL_TOOL_NAME, 'alpha'),
            ],
          }),
        ),
      ),
    ).toEqual({ invocations: {} });
  });
  it('特殊对象键按普通技能名称计数', () => {
    expect(
      skillStatistics(
        log(
          assistantMessage({ toolCalls: [toolCall('1', SKILL_TOOL_NAME, { name: '__proto__' })] }),
        ),
      ).invocations,
    ).toEqual({ ['__proto__']: 1 });
  });
});
