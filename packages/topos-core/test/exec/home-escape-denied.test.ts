/**
 * **缺省可写根放开到用户主目录之后，逃逸面必须被挖掉。**
 *
 * 这条是独立评审用真 `sandbox-exec` 探针挖出来的，而仓里**一条用例都没有**——
 * 「缺省可写根放开到整个主目录」那次改动的注释写着「放开它没有顺手放掉什么」，
 * 实测结果是：默认档（`workspace-write`，用户不需要点任何东西）下
 *
 *     ~/.zshrc                          可写
 *     ~/.ssh/authorized_keys            可写
 *     ~/Library/LaunchAgents/evil.plist 可写
 *
 * 每一条都是**逃出沙箱**，不是「多写了几个文件」：写一行进 `~/.zshrc`，用户下次开
 * 终端就是沙箱外任意命令执行。
 *
 * ## 判据落在策略上，不落在真进程上
 *
 * 真跑 `sandbox-exec` 只在 darwin 上成立，而这条约束在 Linux（bwrap/Landlock）
 * 上同样要成立。判据因此落在**这一层算出来的拒绝根**——那是三个后端共同的输入，
 * 后端各自怎么把它翻成自己的方言，由各自的用例守。
 *
 * ## 为什么断言「每一条都在」而不是「数量对得上」
 *
 * 数量对得上是一句关于实现的话；「`~/.ssh` 在拒绝清单里」是一句关于安全性质的话。
 * 清单只增不减（那份注释里写死了这条），按数量断会让每次新增都要改用例，而改用例
 * 的人不会重新想一遍「这条为什么在」。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { homeEscapePaths } from '@/scope/runtime-access.js';

const HOME = path.join(path.sep, 'home', 'someone');

/** 每一条都要说得出「它被写之后，什么时候会以什么身份执行」。 */
const MUST_BE_DENIED: readonly (readonly [string, string])[] = [
  ['.zshrc', '用户下次开终端就执行'],
  ['.zshenv', 'zsh 即便 `-c` 也读它'],
  ['.bashrc', '同 .zshrc'],
  ['.bash_profile', '登录 shell 就执行'],
  ['.profile', '登录 shell 就执行'],
  [path.join('Library', 'LaunchAgents'), 'macOS 下次登录持久化执行'],
  [path.join('.config', 'systemd', 'user'), 'Linux 下次登录持久化执行'],
  [path.join('.config', 'autostart'), 'Linux 桌面自启'],
  ['.ssh', 'authorized_keys 是远程接入，config 的 ProxyCommand 下次 ssh 就跑'],
  ['.gitconfig', 'core.pager 与 alias 下一次 git 就跑'],
  ['.aws', '凭证：可写即可替换，替换即外发'],
  ['.gnupg', '同上'],
  ['.netrc', '同上'],
];

describe('用户主目录之下的逃逸面', () => {
  it.each(MUST_BE_DENIED)('%s 必须在拒绝清单里——%s', (segment) => {
    expect(homeEscapePaths(HOME)).toContain(path.join(HOME, segment));
  });

  /**
   * **反向那一条：不许顺手把整个主目录拒掉。**
   *
   * 只有正向断言的话，「返回 `[homedir]` 本身」这种实现照样全绿——而它的现象是
   * `npm install` 又装不了依赖，也就是把这条放宽整个撤销了，且没有一处说得出为什么。
   */
  it('主目录本身与常用缓存落点不在拒绝清单里——那正是这条放宽要买的东西', () => {
    const denied = homeEscapePaths(HOME);

    expect(denied).not.toContain(HOME);
    for (const cache of ['.npm', '.cache', '.cargo', '.rustup', '.pyenv']) {
      expect(denied).not.toContain(path.join(HOME, cache));
    }
  });

  it('每一条都是主目录之下的绝对路径——相对路径进了清单等于没进', () => {
    for (const one of homeEscapePaths(HOME)) {
      expect(path.isAbsolute(one)).toBe(true);
      expect(one.startsWith(HOME + path.sep)).toBe(true);
    }
  });
});
