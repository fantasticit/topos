/**
 * **资产的正文文件名只有一处定义，且转得出去。**
 *
 * `SKILL.md` 与 `WORKFLOW.md` 这两个名字，运行时要用它拼路径、宿主要用它扫目录。
 * 而 `WORKFLOW_FILE_NAME` 此前只留在 `node/index.ts` 里，`@topos/core/node` 又不在
 * 包的 exports 上——于是命令行抄了一份、桌面宿主抄了三份。
 *
 * 抄错的后果**不报错**：流程一条都列不出来，界面上就是空的，用户以为自己没写过。
 */
import { describe, expect, it } from 'vitest';

import { SKILL_FILE_NAME, WORKFLOW_FILE_NAME } from '@/index';

describe('资产文件名', () => {
  it('从包的根入口转得出去——宿主才不必自己抄一份', () => {
    expect(SKILL_FILE_NAME).toBe('SKILL.md');
    expect(WORKFLOW_FILE_NAME).toBe('WORKFLOW.md');
  });
});
