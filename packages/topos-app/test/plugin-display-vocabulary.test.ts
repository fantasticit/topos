/** App 验证开放呈现协议；具体插件的发行审计不应反向进入宿主测试。 */
import { describe, expect, it } from 'vitest';
import { presentationOf } from '@/presentation.js';
import { appPresentations } from '@/ui-extensions.js';
import { FALLBACK_ICON } from '@/agent-identity.js';

describe('插件 L0 呈现的开放图标协议', () => {
  it('自带图标在安装期间可解析，撤销只回退图标而不丢失独立色调和内容', () => {
    const owner = 'fixture-l0-display';
    const icon = `${owner}:probe`;
    const value = {
      title: '探针记录',
      icon,
      tone: 'cyan',
      blocks: [{ kind: 'text', text: '记录正文' }],
    };
    const before = presentationOf(value);
    expect(before?.icon).toBe(FALLBACK_ICON);
    const stop = appPresentations.register(owner, {
      icons: { [icon]: { paths: ['M2 2 L22 22'] } },
    });
    try {
      const during = presentationOf(value);
      expect(during).toEqual({ ...before, icon });
      expect(during?.tone).toBe(value.tone);
    } finally {
      stop();
    }
    expect(presentationOf(value)).toEqual(before);
  });

  it('未知图标不影响合法色调，未知色调不影响已知图标', () => {
    const valid = presentationOf({ title: '记录', icon: 'terminal', tone: 'cyan' });
    expect(presentationOf({ title: '记录', icon: 'not-registered', tone: 'cyan' })).toEqual({
      ...valid,
      icon: FALLBACK_ICON,
    });
    expect(presentationOf({ title: '记录', icon: 'terminal', tone: 'not-registered' })?.icon).toBe(
      valid?.icon,
    );
  });
});
