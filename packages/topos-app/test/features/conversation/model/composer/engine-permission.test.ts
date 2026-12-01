/**
 * P1-d 权限四档的判据：哪几档摆得出来、哪几档禁用、提交时实际带哪一档、菜单横向怎么避让视口。
 *
 * 守住的不变量：
 * - 不在模型行声明档位里的档只禁用，不被选中、不被提交（「不支持档可点」即红）；
 * - 缺省是「越界询问」，提交档位永远取自行的可用档，不悄悄落到最宽一档；
 * - 菜单右缘不越出视口。
 */
import { describe, expect, it } from 'vitest';

import {
  ENGINE_PERMISSION_DEFAULT,
  effectiveEnginePermission,
  enginePermissionRows,
  horizontalShiftOf,
} from '@/features/conversation/model/composer/engine-permission.js';

describe('引擎权限档的可选性', () => {
  it('四档按放行程度升序全部摆出，只有声明的档可选', () => {
    expect(enginePermissionRows(['ask-outside', 'native-auto', 'full'])).toEqual([
      { level: 'read-only', disabled: true },
      { level: 'ask-outside', disabled: false },
      { level: 'native-auto', disabled: false },
      { level: 'full', disabled: false },
    ]);
  });

  it('行上没有声明档位时四档都可选，交给宿主按行校验', () => {
    expect(enginePermissionRows(undefined).every((row) => !row.disabled)).toBe(true);
  });
});

describe('提交时实际带哪一档', () => {
  it('缺省是越界询问', () => {
    expect([
      ENGINE_PERMISSION_DEFAULT,
      effectiveEnginePermission(undefined, ['read-only', 'ask-outside', 'native-auto', 'full']),
    ]).toEqual(['ask-outside', 'ask-outside']);
  });

  it('用户选过且该行支持时用用户选的', () => {
    expect(effectiveEnginePermission('native-auto', ['ask-outside', 'native-auto'])).toBe(
      'native-auto',
    );
  });

  it('用户选的档换到不支持它的行上，回到缺省档而不是沿用', () => {
    expect(effectiveEnginePermission('read-only', ['ask-outside', 'native-auto', 'full'])).toBe(
      'ask-outside',
    );
  });

  it('缺省档也不支持时取最低的受限档，绝不自动落到完全放行', () => {
    expect([
      effectiveEnginePermission(undefined, ['native-auto', 'full']),
      effectiveEnginePermission('ask-outside', ['full']),
    ]).toEqual(['native-auto', undefined]);
  });

  it('完全放行只在用户自己选过时才成立', () => {
    expect(effectiveEnginePermission('full', ['ask-outside', 'full'])).toBe('full');
  });
});

describe('菜单横向避让', () => {
  it('右缘会越出视口时整体左移，留出边距', () => {
    expect(horizontalShiftOf({ left: 230, width: 280 }, 430)).toBe(430 - 16 - 280 - 230);
  });

  it('放得下时不动', () => {
    expect(horizontalShiftOf({ left: 100, width: 280 }, 1100)).toBe(0);
  });

  it('左移不越过左边距', () => {
    expect(horizontalShiftOf({ left: 20, width: 400 }, 300)).toBe(16 - 20);
  });
});
