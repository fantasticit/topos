import { describe, expect, it } from 'vitest';

import { pluginErrorMessageOf } from '@/app/composition/plugin-error-text.js';

function hostError(code: string, data: Record<string, unknown>, message = code) {
  return Object.assign(new Error(message), { data: { code, ...data } });
}

describe('只回码与插件标识的拒绝由界面按目录拼', () => {
  const catalog = [{ id: '@fixture/holder', capability: { title: '合成运行时' } }];

  it('召唤被拒：说出归属插件的显示名，不出现标识', () => {
    const text = pluginErrorMessageOf(
      hostError('SUMMON_SESSION_HELD', { pluginId: '@fixture/holder' }),
      catalog,
    );
    expect(text).toContain('「合成运行时」');
    expect(text).not.toContain('@fixture/holder');
  });

  it('解析不到显示名走通用说法；认不出的码原样交回', () => {
    const unknown = pluginErrorMessageOf(
      hostError('SUMMON_SESSION_HELD', { pluginId: '@fixture/gone' }),
      catalog,
    );
    expect(unknown).not.toContain('@fixture/gone');
    expect(unknown).not.toContain('「');
    expect(pluginErrorMessageOf(hostError('OTHER', {}, '原话'), catalog)).toBe('原话');
  });
});
