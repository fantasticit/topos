/**
 * **清单里声明的每一张头像，盘上都得有。**
 *
 * 这一条守的是一个**没有任何一处会报错**的形态：解析器只校验路径不越界（它收的是
 * 一份文本，不认识文件系统），宿主取不到时回一个失败，而界面拿到失败就画兜底图标
 * ——那与「这个包没声明头像」在屏幕上**一模一样**。于是一份 `avatar` 指错了的清单
 * 看起来完全正常，只是那位专家永远没有脸。
 *
 * 实物里这两种缺口都真的出现过：`trading-agent` 的上游清单声明了 14 条 avatar 而
 * 一张图都没带，`software-company` 的 5 位成员同样。两处都在导入时把声明去掉了
 * ——**去掉声明，不是去掉校验**。
 *
 * 反过来那半条也在：盘上有 `avatars/expert.png` 却没写进清单的包，此前有 10 个。
 * 那一半不由本文件守——「没写就是没有」是一条裁决（`package-display.ts`：不许猜一条
 * 约定路径），本文件只保证写了的都取得到。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_EXPERT_PACKAGES_DIR } from '@/index';

interface Declared {
  readonly where: string;
  readonly file: string;
}

function declaredAvatars(): readonly Declared[] {
  const found: Declared[] = [];
  for (const pkg of readdirSync(BUILTIN_EXPERT_PACKAGES_DIR)) {
    const root = path.join(BUILTIN_EXPERT_PACKAGES_DIR, pkg);
    if (!statSync(root).isDirectory()) {
      continue;
    }
    const manifest = JSON.parse(readFileSync(path.join(root, 'expert.json'), 'utf8')) as {
      avatar?: unknown;
      members?: readonly { id?: unknown; avatar?: unknown }[];
    };
    if (typeof manifest.avatar === 'string') {
      found.push({ where: pkg, file: path.join(root, manifest.avatar) });
    }
    for (const member of manifest.members ?? []) {
      if (typeof member.avatar === 'string') {
        found.push({ where: `${pkg}/${String(member.id)}`, file: path.join(root, member.avatar) });
      }
    }
  }
  return found;
}

describe('随仓预制的头像', () => {
  it('清单里声明的每一张都在盘上', () => {
    const missing = declaredAvatars()
      .filter((one) => !existsSync(one.file))
      .map((one) => one.where);

    expect(missing).toEqual([]);
  });

  /**
   * **条数不能塌到零**：`declaredAvatars` 一旦读错键（比如上游把 `avatar` 改名），
   * 上面那条断言在空表上恒真。盘上实测 19 张包级 + 21 张成员级，阈值取 30 留余量。
   */
  it('扫到的声明数不为零——否则上面那条是在空表上恒真', () => {
    expect(declaredAvatars().length).toBeGreaterThan(30);
  });
});
