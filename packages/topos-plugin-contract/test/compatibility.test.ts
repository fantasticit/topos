import { describe, expect, it } from 'vitest';

import {
  PLUGIN_STATES,
  negotiatePluginProtocol,
  type PluginProtocolVersion,
} from '@/index.js';

const supported: PluginProtocolVersion = { major: 1, minor: 0 };

describe('插件协议协商', () => {
  it('拒绝不同主版本', () => {
    expect(negotiatePluginProtocol({ major: 2, minor: 0 }, supported)).toEqual({
      compatible: false,
      code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
      supported,
      requested: { major: 2, minor: 0 },
    });
  });

  it('同主版本的新 minor 可进入严格字段解析后的兼容路径', () => {
    expect(negotiatePluginProtocol({ major: 1, minor: 7 }, supported)).toEqual({
      compatible: true,
      supported,
      requested: { major: 1, minor: 7 },
    });
  });
});

describe('插件权威状态', () => {
  it('覆盖设计定义的全部状态且没有宿主私有别名', () => {
    expect(PLUGIN_STATES).toEqual([
      'discovered',
      'approval-required',
      'disabled',
      'activating',
      'active',
      'incompatible',
      'migration-pending',
      'unavailable',
      'degraded',
      'failed',
      'draining',
      'disabled-with-leaks',
    ]);
  });
});
