import { describe, expect, it } from 'vitest';
import { externalConfigOf } from '@/config.js';

describe('外部 Agent 档案', () => {
  it('内置 Codex 默认使用 Astra，已保存的模型选择不被覆盖', () => {
    const defaults = externalConfigOf({});
    const codex = defaults.profiles.find((profile) => profile.id === 'codex')!;
    expect(codex.model).toBe('gpt-6-astra');
    expect(
      externalConfigOf({
        'topos.external-agent': { version: 1, profiles: [{ ...codex, model: 'custom-model' }] },
      }).profiles[0]?.model,
    ).toBe('custom-model');
  });
  it('拒绝重复身份，避免恢复任务指向另一个程序', () => {
    const profile = {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      enabled: true,
      command: 'codex',
    };
    expect(() =>
      externalConfigOf({ 'topos.external-agent': { version: 1, profiles: [profile, profile] } }),
    ).toThrow();
  });
});
