import { describe, expect, it } from 'vitest';

import type { ElicitRequest } from '@modelcontextprotocol/client';
import type { InputRequest } from '@topos/core/protocol';

import { createMcpElicitationHandler } from '@/elicitation';

describe('MCP elicitation', () => {
  it('form 按属性顺序收集并转换字符串、数字、布尔、单选和多选', async () => {
    const seen: InputRequest[] = [];
    const replies = [
      { outcome: 'answered' as const, value: 'alpha' },
      { outcome: 'answered' as const, value: '42' },
      { outcome: 'answered' as const, choiceId: 'true' },
      { outcome: 'answered' as const, choiceId: 'blue' },
      { outcome: 'answered' as const, choiceIds: ['read', 'write'] },
    ];
    const handler = createMcpElicitationHandler(async (request) => {
      seen.push(request);
      return replies[seen.length - 1] ?? { outcome: 'unavailable' };
    }, undefined);

    const result = await handler({
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message: '请补充',
        requestedSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            limit: { type: 'number' },
            exact: { type: 'boolean' },
            color: { type: 'string', enum: ['red', 'blue'] },
            scopes: { type: 'array', items: { type: 'string', enum: ['read', 'write'] } },
          },
        },
      },
    } as ElicitRequest);

    expect(seen.map((request) => request.prompt.split('\n').at(-1))).toEqual([
      'query',
      'limit',
      'exact',
      'color',
      'scopes',
    ]);
    expect(seen[4]?.multiple).toBe(true);
    expect(result).toEqual({
      action: 'accept',
      content: { query: 'alpha', limit: 42, exact: true, color: 'blue', scopes: ['read', 'write'] },
    });
  });

  it('URL 只交给应答通道展示，取消映射为 cancel', async () => {
    const seen: InputRequest[] = [];
    const handler = createMcpElicitationHandler(async (request) => {
      seen.push(request);
      return { outcome: 'cancelled' };
    }, undefined);

    const result = await handler({
      method: 'elicitation/create',
      params: {
        mode: 'url',
        message: '完成授权',
        elicitationId: 'e1',
        url: 'https://localhost/authorize',
      },
    } as ElicitRequest);

    expect(seen).toEqual([
      { type: 'input', prompt: '完成授权', url: 'https://localhost/authorize' },
    ]);
    expect(result).toEqual({ action: 'cancel' });
  });

  it('可选字段允许省略，无效数字、格式和多选数量会重新询问', async () => {
    const seen: InputRequest[] = [];
    const replies = [
      { outcome: 'answered' as const, value: 'not-a-number' },
      { outcome: 'answered' as const, value: '3' },
      { outcome: 'answered' as const, value: 'invalid' },
      { outcome: 'answered' as const, value: 'person@127.0.0.1' },
      { outcome: 'answered' as const, choiceIds: ['read'] },
      { outcome: 'answered' as const, choiceIds: ['read', 'write'] },
    ];
    const handler = createMcpElicitationHandler(async (request) => {
      seen.push(request);
      if (seen.length === 1) {
        return {
          outcome: 'answered',
          choiceId: request.choices?.find((choice) => choice.label === '不提供此项')?.id ?? '',
        };
      }
      return replies[seen.length - 2] ?? { outcome: 'unavailable' };
    }, undefined);

    const result = await handler({
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message: '请补充',
        requestedSchema: {
          type: 'object',
          required: ['count', 'email', 'scopes'],
          properties: {
            note: { type: 'string' },
            count: { type: 'integer', minimum: 1, maximum: 5 },
            email: { type: 'string', format: 'email' },
            scopes: {
              type: 'array',
              minItems: 2,
              items: { type: 'string', enum: ['read', 'write'] },
            },
          },
        },
      },
    } as ElicitRequest);

    expect(seen).toHaveLength(7);
    expect(seen[2]?.prompt).toContain('输入不符合要求');
    expect(seen[4]?.prompt).toContain('输入不符合要求');
    expect(seen[6]?.prompt).toContain('输入不符合要求');
    expect(result).toEqual({
      action: 'accept',
      content: { count: 3, email: 'person@127.0.0.1', scopes: ['read', 'write'] },
    });
  });

  it('可选自由文本可分别表达空字符串与省略', async () => {
    const seen: InputRequest[] = [];
    const handler = createMcpElicitationHandler(async (request) => {
      seen.push(request);
      const label = seen.length === 1 ? '提交空字符串' : '不提供此项';
      return {
        outcome: 'answered',
        choiceId: request.choices?.find((choice) => choice.label === label)?.id ?? '',
      };
    }, undefined);

    const result = await handler({
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message: '请补充',
        requestedSchema: {
          type: 'object',
          properties: {
            empty: { type: 'string', minLength: 0 },
            omitted: { type: 'string' },
          },
        },
      },
    } as ElicitRequest);

    expect(seen[0]?.choices?.map((choice) => choice.label)).toContain('提交空字符串');
    expect(seen[1]?.choices?.map((choice) => choice.label)).toContain('不提供此项');
    expect(result).toEqual({ action: 'accept', content: { empty: '' } });
  });

  it('可选自由字段把辅助选项标成允许自定义，并接受普通非空值', async () => {
    const seen: InputRequest[] = [];
    const handler = createMcpElicitationHandler(async (request) => {
      seen.push(request);
      return { outcome: 'answered', value: '正常内容' };
    }, undefined);

    const result = await handler({
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message: '请补充',
        requestedSchema: {
          type: 'object',
          properties: { note: { type: 'string' } },
        },
      },
    } as ElicitRequest);

    expect(seen[0]?.allowCustom).toBe(true);
    expect(result).toEqual({ action: 'accept', content: { note: '正常内容' } });
  });
});
