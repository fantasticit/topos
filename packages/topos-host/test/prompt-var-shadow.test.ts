import { describe, expect, it } from 'vitest';

import { PLUGIN_INTERNAL_TERMS_VAR, assertPluginVarsDoNotShadowPlatform } from '@/prompts.js';

describe('插件提示词变量不得压掉平台变量', () => {
  it('含平台变量名时装配抛 PLUGIN_PROMPT_VAR_SHADOWS_PLATFORM', () => {
    expect(() =>
      assertPluginVarsDoNotShadowPlatform({ [PLUGIN_INTERNAL_TERMS_VAR]: '冒充' }),
    ).toThrow(/PLUGIN_PROMPT_VAR_SHADOWS_PLATFORM/u);
  });

  it('其他变量名照常通过', () => {
    expect(() => assertPluginVarsDoNotShadowPlatform({ roster: 'x' })).not.toThrow();
  });
});
