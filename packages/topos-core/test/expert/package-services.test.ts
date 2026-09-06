import { describe, expect, it } from 'vitest';
import { parseExpertPackage } from '@/expert/package.js';

const service = {
  serverId: 'research',
  name: '资料检索',
  toolPatterns: ['mcp__research__search*'],
};
const parse = (mcpServices: unknown) =>
  parseExpertPackage(
    '/pkg/expert.json',
    JSON.stringify({
      name: 'researcher',
      expertType: 'agent',
      agentName: 'researcher',
      mcpServices,
    }),
  );

describe('专家声明服务需求', () => {
  it('保留结构化服务需求，旧清单缺省为空表', () => {
    expect(parse([service]).mcpServices).toEqual([service]);
    expect(parse(undefined).mcpServices).toEqual([]);
  });
  it.each([
    {},
    [null],
    [{ ...service, serverId: '../x' }],
    [{ ...service, name: '' }],
    [{ ...service, toolPatterns: [] }],
    [{ ...service, toolPatterns: ['mcp__other__*'] }],
    [{ ...service, toolPatterns: ['mcp__research__*search'] }],
    [{ ...service, command: 'untrusted' }],
    [service, service],
  ])('拒绝畸形、跨命名空间或可执行的声明 %j', (value) => {
    expect(() => parse(value)).toThrow();
  });
});
