import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_APPROVED_MODES,
  AUTOMATION_APPROVED_MODE_LABELS,
  AUTOMATION_APPROVED_MODE_OPTIONS,
} from '@/ui/automation-draft.js';
import { approvedModeLabelOf } from '@/ui/automation-view.js';

describe('无人值守执行权限的档位名只有一份', () => {
  it('编辑页与列表卡片逐档使用同一个名称', () => {
    for (const mode of AUTOMATION_APPROVED_MODES) {
      const inEditor = AUTOMATION_APPROVED_MODE_OPTIONS.find((one) => one.value === mode)?.label;
      expect(inEditor).toBe(approvedModeLabelOf(mode));
      expect(inEditor).toBe(AUTOMATION_APPROVED_MODE_LABELS[mode]);
    }
  });

  it('两档名称互不相同', () => {
    expect(new Set(Object.values(AUTOMATION_APPROVED_MODE_LABELS)).size).toBe(
      AUTOMATION_APPROVED_MODES.length,
    );
  });
});
