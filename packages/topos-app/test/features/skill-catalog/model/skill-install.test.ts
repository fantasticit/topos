/**
 * **上传压缩包装技能：界面这一侧的判定。**
 *
 * 这里只有纯逻辑——「这个后缀认不认」「它会装成什么名字」「是不是撞上已经装过的」。
 * 三件事都必须**在把几十 MB base64 发出去之前**说得出来，否则用户等完一次上传
 * 才看到「不支持 .rar」。
 *
 * 后缀表与基名判定**不在本包**：它们从 `@topos/core/protocol` 引，与真正解压的那一侧
 * 是同一个函数。本文件守的是"没有第二份判定"这件事本身。
 */
import { ARCHIVE_SUFFIXES } from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import {
  archivePlanOf,
  unsupportedArchiveMessage,
} from '@/features/skill-catalog/model/skill-install.js';

describe('选中一份文件之后能说出什么', () => {
  it('认得的后缀给出缺省技能名', () => {
    expect(archivePlanOf('charts.tar.gz', [])).toEqual({ skillName: 'charts', clash: false });
    expect(archivePlanOf('charts.zip', [])).toEqual({ skillName: 'charts', clash: false });
    expect(archivePlanOf('charts.tgz', [])).toEqual({ skillName: 'charts', clash: false });
    expect(archivePlanOf('charts.tar', [])).toEqual({ skillName: 'charts', clash: false });
  });

  it('不认得的后缀给不出计划——界面据此当场拒，一个字节都不发', () => {
    expect(archivePlanOf('charts.rar', [])).toBeUndefined();
    expect(archivePlanOf('SKILL.md', [])).toBeUndefined();
  });

  it('撞上已经装过的同名技能要说出来：那一次安装会覆盖用户自己攒的东西', () => {
    expect(archivePlanOf('charts.zip', ['charts', 'research'])).toEqual({
      skillName: 'charts',
      clash: true,
    });
    expect(archivePlanOf('charts.zip', ['research'])?.clash).toBe(false);
  });

  it('后缀比对不看大小写：从 Windows 拖来的常是 .ZIP', () => {
    expect(archivePlanOf('Charts.ZIP', [])).toEqual({ skillName: 'Charts', clash: false });
  });
});

describe('拒绝的那句话', () => {
  it('把支持的每一种后缀都说出来，且跟着那张表走', () => {
    const message = unsupportedArchiveMessage('charts.rar');
    for (const suffix of ARCHIVE_SUFFIXES) {
      expect(message.includes(suffix), suffix).toBe(true);
    }
  });

  it('说得出被拒的是哪一份文件——一次选错时用户得知道是哪个', () => {
    expect(unsupportedArchiveMessage('坏东西.rar').includes('坏东西.rar')).toBe(true);
  });
});
