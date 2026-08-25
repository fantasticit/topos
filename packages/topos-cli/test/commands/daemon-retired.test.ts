/**
 * **命令行那套后台服务整条退役了，别让它从后门回来。**
 *
 * 退役的不只是"重复的一套代码"。那一套里有三件各自都足够严重的东西：
 *
 *  1. **一把落盘的长期控制面凭证**（`<home>/daemon/instance.json` 里那个 UUID
 *     `controlToken`）。它正是 `daemon.json` 换成一次性引导凭据时修掉的那件事——
 *     控制面全部方法的权限躺在盘上，含 `session.submit`（任意提示词 → 任意工具）、
 *     `model.upsert`（改端点 → 把密钥外发到别处）、`plugin.kernel.approve`
 *     （那道闸防的正是"模型给自己装插件"）。同一个洞在另一个文件名下又开了一遍。
 *  2. **第二把单实例锁**（固定回环端口 47918）。宿主那个后台服务绑的是端口 0，
 *     它今天**没有互斥**；命令行这一侧再放一把锁挡不住壳（壳直接执行宿主的入口），
 *     结果是两个进程各自认为自己赢了——比一把都没有更坏。
 *  3. **一个不启动宿主的"后台服务"**：拉起来的进程没有控制面、没有自动化存储、
 *     没有调度器，写的也是另一个文件名。现象是壳成功 spawn、子进程打印「已启动」、
 *     然后壳轮询 30 秒超时。
 *
 * 这三样一起装回来只需要一次"把那几个文件恢复一下"，而**没有任何一条别的用例会红**
 * ——那正是这一档存在的理由。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const commandsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'src',
  'commands',
);

/**
 * 只看**可执行的那部分**。
 *
 * 注释里讲"从前是怎么做的、为什么拆掉"是必要的，且那几段正是下一个人读到的唯一
 * 解释——把它们扫成违规，代价是有人为了让用例变绿把解释删掉。
 */
function code(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trimStart();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*');
    })
    .join('\n');
}

function daemonSources(): readonly { readonly name: string; readonly code: string }[] {
  const found = readdirSync(commandsDir)
    .filter((name) => name.startsWith('daemon') && name.endsWith('.ts'))
    .map((name) => ({
      name,
      code: code(readFileSync(path.join(commandsDir, name), 'utf8')),
    }));
  // 防空头支票：一个文件都没扫到的话，下面每一条都恒真。
  expect(found.length).toBeGreaterThanOrEqual(4);
  return found;
}

describe('命令行不再自己维护一个后台服务', () => {
  it('那四个文件已经不在了', () => {
    for (const gone of [
      'daemon-lock.ts',
      'daemon-runtime.ts',
      'daemon-control.ts',
      'daemon-status.ts',
    ]) {
      expect(existsSync(path.join(commandsDir, gone)), gone).toBe(false);
    }
  });

  /** **一个落盘的长期控制面凭证都不许留下。** */
  it('源码里一个字都不提实例文件与长期口令', () => {
    for (const one of daemonSources()) {
      expect(one.code, one.name).not.toContain('instance.json');
      expect(one.code, one.name).not.toContain('controlToken');
      expect(one.code, one.name).not.toContain('randomUUID');
    }
  });

  /** **第二把单实例锁不许存在**，理由见文件头第 2 条。 */
  it('源码里没有那把固定端口的锁', () => {
    for (const one of daemonSources()) {
      expect(one.code, one.name).not.toContain('47918');
      expect(one.code, one.name).not.toContain('47_918');
      // 抢端口做互斥的那条路：`exclusive: true` 是它的签名动作。
      expect(one.code, one.name).not.toContain('exclusive');
    }
  });

  /**
   * **命令行不许再依赖桌面宿主。**
   *
   * 收编之后这条依赖看起来很顺手（引过来就能复用它的端点判定与健康判定），而它的
   * 代价不成比例：那张运行时白名单是**逐个点名**的，加上去就等于宣布"命令行这个
   * 部署里装着桌面宿主"，而本包的存在意义恰恰是"领域无关、可独立发布"。
   * 命令行需要的只有三样：进程号、端口、最近一次心跳的时刻。
   */
  it('没有引入对桌面宿主的依赖', () => {
    for (const one of daemonSources()) {
      expect(one.code, one.name).not.toContain('@topos/host');
    }
  });
});
