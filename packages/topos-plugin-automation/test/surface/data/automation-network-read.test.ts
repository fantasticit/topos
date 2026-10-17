/**
 * 「允许读取网页」在界面数据层的两头（`topos-automation-network-read` design §2.3）：
 * 宿主回来的行与任务文档 → 视图 / 载荷，草稿 ⇄ 载荷。缺这一格一律是关，与解析层同一个极性。
 */
import { describe, expect, it } from 'vitest';

import { asAutomationTaskFields, asAutomationTasks } from '@/surface/data/automation-commands.js';
import {
  automationDraftOf,
  automationTaskOf,
  emptyAutomationDraft,
} from '@/surface/model/automation-draft.js';
import { approvedModeLabelOf, executionScopeLabelOf } from '@/surface/model/automation-view.js';

const DOC = {
  name: '行业动态晨报',
  enabled: true,
  workspaceId: 'w1',
  prompt: '搜索公开报道。',
  approvedMode: 'read-only',
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

describe('宿主回来的任务文档', () => {
  it('编辑载荷：只认 true；缺席或认不出都是关', () => {
    expect(
      [true, false, undefined, 'true'].map(
        (networkRead) => asAutomationTaskFields({ ...DOC, networkRead })?.networkRead,
      ),
    ).toEqual([true, false, false, false]);
  });

  it('列表行：只认 true；缺席即关', () => {
    const rows = [true, undefined].map((networkRead) => ({
      task: { ...DOC, taskId: 't', networkRead },
      nextRun: { state: 'none' },
    }));

    expect(asAutomationTasks(rows).map((one) => one.networkRead)).toEqual([true, false]);
  });
});

describe('草稿 ⇄ 载荷', () => {
  it('新草稿为关；打开再保存原样带回', () => {
    const fields = asAutomationTaskFields({ ...DOC, networkRead: true });

    expect(emptyAutomationDraft('UTC').networkRead).toBe(false);
    expect(automationTaskOf(automationDraftOf(fields!), 0)?.networkRead).toBe(true);
  });
});

describe('「执行权限」那一格的值', () => {
  it('关闭（或缺席）时就是档位名本身；开启时在档位名之后注明', () => {
    for (const mode of ['read-only', 'workspace-write'] as const) {
      const label = approvedModeLabelOf(mode);
      const on = executionScopeLabelOf(mode, true);

      expect([executionScopeLabelOf(mode, false), executionScopeLabelOf(mode, undefined)]).toEqual([
        label,
        label,
      ]);
      expect([on !== label, on.startsWith(label)]).toEqual([true, true]);
    }
  });
});
