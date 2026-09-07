import { describe, expect, it } from 'vitest';
import { externalConfigOf } from '@/config.js';

describe('外部 Agent 档案', () => {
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
