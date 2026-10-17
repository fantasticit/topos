/**
 * 界面一侧对 control 答复的解码：认得出的原样交出，认不出的字段一律丢掉，不猜。
 */
import { describe, expect, it } from 'vitest';

import { settingsResultOf } from '@/settings.js';

describe('配置答复的解码', () => {
  it('可用状态、路径问题、被拒原因、最低版本原样认出', () => {
    expect(
      settingsResultOf({
        executablePath: '/opt/lo/soffice',
        problem: 'not-executable',
        rejected: 'not-absolute',
        status: { available: true, version: '26.8', executable: '/opt/lo/soffice' },
        minimumVersion: '26.2',
      }),
    ).toEqual({
      executablePath: '/opt/lo/soffice',
      problem: 'not-executable',
      rejected: 'not-absolute',
      status: { available: true, version: '26.8', executable: '/opt/lo/soffice' },
      minimumVersion: '26.2',
    });
  });

  it('不可用状态带类别与那句话；排障细节等多余字段丢掉', () => {
    expect(
      settingsResultOf({
        executablePath: '',
        status: { available: false, reason: 'cannot-run', message: '无法启动。', detail: 'EPERM' },
      }),
    ).toEqual({
      executablePath: null,
      status: { available: false, reason: 'cannot-run', message: '无法启动。' },
    });
  });

  it.each([
    ['不是对象', 'oops'],
    ['空值', null],
    ['未知类别', { status: { available: false, reason: 'other', message: '某句话。' } }],
    ['可用却缺版本', { status: { available: true, executable: '/x' } }],
    ['不可用却缺那句话', { status: { available: false, reason: 'cannot-run' } }],
    ['状态不是对象', { status: 'available', problem: 'weird' }],
  ])('%s → 只剩自动查找，不带状态', (_label, value) => {
    expect(settingsResultOf(value)).toEqual({ executablePath: null });
  });
});
