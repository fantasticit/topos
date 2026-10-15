import { describe, expect, it } from 'vitest';

import { CORE_ORIGIN } from '@topos/core';

import { HOST_PROMPTS_DIR, HOST_PROMPT_DIRS } from '@/prompts.js';

describe('宿主静态提示词目录', () => {
  it('只包含宿主人格，不枚举任何插件目录', () => {
    expect(HOST_PROMPT_DIRS).toEqual([{ dir: HOST_PROMPTS_DIR, origin: CORE_ORIGIN }]);
  });
});
