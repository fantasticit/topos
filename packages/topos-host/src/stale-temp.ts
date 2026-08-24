/**
 * **上一次没写完的原子写留在数据根上的那些中间文件，起来的时候扫掉。**
 *
 * ## 为什么必须有人来扫
 *
 * `writeFileAtomic`（core 的 `store/local/atomic-write.ts`，全仓唯一那一份）是
 * 「建 `<目标>.<uuid>.tmp` → 写 → fsync → rename」。它自己那道 `catch` 里有 `unlink`，
 * 但那道 `catch` **只在写失败时跑得到**；进程在这四步之间**被杀**（`SIGKILL`、崩溃、
 * 掉电）时一行都跑不到，中间文件就此留在盘上，而且**没有任何一处会报错**。
 *
 * 用户机器上实测到十四个 `daemon.json.<uuid>.tmp`：十二个 0 字节（死在建文件与写入
 * 之间），两个 134 字节、内容完整（死在 fsync 与 rename 之间）。两种形状都逐字复现过。
 *
 * 那个进程自己已经不在了，所以**只有下一次启动扫得掉它们**。
 *
 * ## 这不是洁癖，是一条泄漏
 *
 * 那两个有内容的里面躺着**完整的一次性引导凭据**（`daemon-endpoint.ts` 的
 * `bootstrap` 字段，64 字符）。而 core 那两份保护清单
 * （`scope/runtime-access.ts` 的 `CREDENTIAL_FILES` / `CRITICAL_FILES`）判的是
 * **路径段逐字相等**：`daemon.json` 在册，`daemon.json.<uuid>.tmp` 不在——
 * 于是 `Read` / `Grep` 读得到它，而读正主是被拒的。
 *
 * 同一个形状对 `config.json` 成立，那份里是**明文模型密钥**。
 *
 * 扫掉残留是把**留在盘上的那一份**消掉；**写入过程中那零点几秒的中间文件仍然漏**，
 * 那要 core 的清单认得 `<在册文件>.<uuid>.tmp` 这个形状才补得上，不在本模块的范围里。
 * 不在这里假装它已经解决了。
 *
 * ## 为什么扫得起
 *
 * 调用点排在抢到单实例锁之后（`main.ts`）：锁在手就意味着这个数据根上没有第二个
 * 后台服务，此刻还留着的中间文件按定义都是**没有主人**的。反过来，扫在抢锁之前
 * 就是在删另一个进程正在写的那个文件——它的 rename 会当场 `ENOENT`。
 *
 * **只扫数据根这一层，不往下递归。** 两份保护清单上那两个文件（`daemon.json` /
 * `config.json`）都落在根上，而 `blobs/` 底下那些半截 `.tmp` 是另一回事：那里的读取
 * 本来就按"文件名不是合法定位符就跳过"处理（`blob-store.ts`），且里面没有凭据。
 * 递归下去只会把一次启动变成一次全盘扫描。
 */
import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';

/**
 * 原子写的中间文件名（`<目标>.<uuid>.tmp`）。
 *
 * **按完整的 uuid 形态精确匹配，不是笼统的 `.tmp` 后缀**——判据与 core 的
 * `doc-store.ts` 里那一条同形，理由也一样：用户自己放一份名叫 `notes.tmp` 的东西
 * 在数据根上，被这里顺手删掉比留几个中间文件危险得多。
 */
const TEMPORARY_FILE = /\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

/**
 * 扫一遍数据根这一层，删掉所有原子写留下的中间文件，返回删掉的那些文件名。
 *
 * **一个字节都不许抛出去**：这是一次清理，不是启动的前提条件。数据根还不存在、
 * 权限不对、某一个删不掉——这些都不该让后台服务起不来，代价至多是那几个文件多留
 * 一轮。返回值交给调用方留痕：删了几个是排障时唯一说得出"上一次不是正常退出"的线索。
 */
export async function sweepStaleTemporaries(home: string): Promise<readonly string[]> {
  let entries: readonly string[];
  try {
    entries = await readdir(home);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of entries.filter((entry) => TEMPORARY_FILE.test(entry))) {
    try {
      await unlink(path.join(home, name));
      removed.push(name);
    } catch {
      // 删不掉的那一个不许连累其余：它下一次启动还会再被扫到。
    }
  }
  return removed;
}
