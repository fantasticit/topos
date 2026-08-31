import { expect, it, vi } from 'vitest';
import { hostFactsOf, submitGenUiAction } from '@/control.js';

it('中文工作区与含空格会话标识沿用运行时路径规则，动作返回原会话', async () => {
  const submit = vi.fn().mockResolvedValue({});
  const readSessionLog = vi.fn().mockResolvedValue([{}]);
  await submitGenUiAction(
    {
      capabilityEnabled: async () => true,
      readSessionLog,
      agentHost: { submitToSession: submit },
    },
    {
      workspaceId: '测试',
      sessionId: '研究 1',
      document: { items: [{ type: 'button', label: '确认', action: '继续' }] },
      action: '继续',
      values: {},
    },
  );
  expect(readSessionLog).toHaveBeenCalledWith('测试', '研究 1');
  expect(submit).toHaveBeenCalledWith('测试', '研究 1', expect.any(String), 'read-only');
});

it('仅将用户选定动作与字段送回指定会话，固定只读且不携带预批准', async () => {
  const submit = vi.fn().mockResolvedValue({});
  const readSessionLog = vi
    .fn()
    .mockResolvedValue([{ seq: 1, value: { type: 'session.started' } }]);
  const facts = {
    capabilityEnabled: async () => true,
    readSessionLog,
    agentHost: { submitToSession: submit },
  };
  const document = {
    items: [
      { type: 'input', id: 'topic', label: '主题' },
      { type: 'button', label: '提交', action: '分析输入内容' },
    ],
  };
  await submitGenUiAction(facts, {
    workspaceId: 'ws',
    sessionId: 's1',
    document,
    action: '分析输入内容',
    values: { topic: '统计' },
  });
  expect(readSessionLog).toHaveBeenCalledWith('ws', 's1');
  expect(submit).toHaveBeenCalledWith(
    'ws',
    's1',
    JSON.stringify({ kind: 'genui.action', action: '分析输入内容', values: { topic: '统计' } }),
    'read-only',
  );
});

it.each([
  { workspaceId: '../escape' },
  { sessionId: '' },
  { document: { items: [{ type: 'html' }] } },
  { action: '未知' },
  { values: null },
  { values: { unknown: 'secret' } },
  { values: { topic: 'x'.repeat(4097) } },
  { values: { topic: 12 } },
  { values: { choice: 'not-in-options' } },
  { values: { toggle: 'true' } },
  { values: { size: Infinity } },
  { values: { size: 11 } },
])('无效动作输入拒绝触达提交端口：%j', async (patch) => {
  const submit = vi.fn();
  const facts = {
    capabilityEnabled: async () => true,
    readSessionLog: async () => [{}],
    agentHost: { submitToSession: submit },
  };
  const document = {
    items: [
      { type: 'input', id: 'topic', label: '主题' },
      { type: 'select', id: 'choice', label: '选择', options: ['a', 'b'] },
      { type: 'checkbox', id: 'toggle', label: '开关' },
      { type: 'slider', id: 'size', label: '数量', min: 0, max: 10 },
      { type: 'button', label: '确认', action: '继续' },
    ],
  };
  await expect(
    submitGenUiAction(facts, {
      workspaceId: 'ws',
      sessionId: 's',
      document,
      action: '继续',
      values: {},
      ...patch,
    }),
  ).rejects.toThrow();
  expect(submit).not.toHaveBeenCalled();
});

it('缺失宿主端口、停用或空会话不能声称提交成功，真实提交异常原样拒绝', async () => {
  expect(() => hostFactsOf(null)).toThrow();
  const submit = vi.fn().mockRejectedValue(new Error('provider failed'));
  const facts = {
    capabilityEnabled: vi.fn().mockResolvedValue(false),
    readSessionLog: vi.fn().mockResolvedValue([]),
    agentHost: { submitToSession: submit },
  };
  expect(hostFactsOf(facts)).toBe(facts);
  const params = {
    workspaceId: 'ws',
    sessionId: 's',
    document: { items: [{ type: 'button', label: '确认', action: '继续' }] },
    action: '继续',
    values: {},
  };
  await expect(submitGenUiAction(facts, params)).rejects.toThrow();
  facts.capabilityEnabled.mockResolvedValue(true);
  await expect(submitGenUiAction(facts, params)).rejects.toThrow();
  facts.readSessionLog.mockResolvedValue([{}]);
  await expect(submitGenUiAction(facts, params)).rejects.toThrow('provider failed');
});

it('读取历史期间停用插件不能继续提交', async () => {
  const submit = vi.fn();
  const capabilityEnabled = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  const facts = {
    capabilityEnabled,
    readSessionLog: async () => [{}],
    agentHost: { submitToSession: submit },
  };
  await expect(
    submitGenUiAction(facts, {
      workspaceId: 'ws',
      sessionId: 's',
      document: { items: [{ type: 'button', label: '确认', action: '继续' }] },
      action: '继续',
      values: {},
    }),
  ).rejects.toThrow();
  expect(submit).not.toHaveBeenCalled();
});

it('客户端提交不能绕过滑块的步长约束', async () => {
  const submit = vi.fn();
  const facts = {
    capabilityEnabled: async () => true,
    readSessionLog: async () => [{}],
    agentHost: { submitToSession: submit },
  };
  await expect(
    submitGenUiAction(facts, {
      workspaceId: 'ws',
      sessionId: 's',
      document: {
        items: [
          { type: 'slider', id: 'amount', label: '数量', min: 0, max: 10, step: 2 },
          { type: 'button', label: '确认', action: '继续' },
        ],
      },
      action: '继续',
      values: { amount: 3 },
    }),
  ).rejects.toThrow();
  expect(submit).not.toHaveBeenCalled();
});
