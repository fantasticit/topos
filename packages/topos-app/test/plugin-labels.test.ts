/**
 * 插件权限那几个词是**授权界面上唯一的判据**，因此两件事必须成立：说得出人话、
 * 分得出轻重。
 */
import { PLUGIN_CAPABILITIES } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { capabilityLabelOf, capabilityToneOf, riskToneOf } from '@/plugin-labels.js';

describe('插件权限', () => {
  it('协议里的每一档都有中文名——原样摆出来等于让用户读接口', () => {
    const raw = PLUGIN_CAPABILITIES.filter((one) => capabilityLabelOf(one) === one);

    expect(raw).toEqual([]);
  });

  it('出网与起子进程是最重的一档，读文件不是', () => {
    expect(capabilityToneOf('network')).toBe('rose');
    expect(capabilityToneOf('subprocess')).toBe('rose');
    expect(capabilityToneOf('workspace-write')).not.toBe('rose');
    expect(capabilityToneOf('workspace-read')).toBe('slate');
  });

  it('认不出的权限走警示档——不知道它要什么，就不该看起来无害', () => {
    expect(capabilityLabelOf('gpu-access')).toBe('gpu-access');
    expect(capabilityToneOf('gpu-access')).toBe('amber');
  });

  it('整张卡按最重的那一档定色', () => {
    expect(riskToneOf(['workspace-read', 'network'])).toBe('rose');
    expect(riskToneOf(['workspace-read', 'workspace-write'])).toBe('amber');
    expect(riskToneOf(['workspace-read', 'ask-user'])).toBe('slate');
    expect(riskToneOf([])).toBe('slate');
  });
});
