/**
 * **`daemon-stdin-shutdown.test.ts` 里那个真的后台服务进程。**
 *
 * 它走的是产线入口本身（`startFromArgv`），不是 `startDaemon`——这条用例要证的正是
 * "关停行与 stdin 的 EOF 这两条线**真的接上了**"，而那两根接线只存在于 `startFromArgv`
 * 里（`startDaemon` 刻意不碰 stdin、不碰信号，好让那七步测得出来）。用 `startDaemon`
 * 造这个夹具，就等于把要测的那两行绕过去。
 *
 * 用法：`node <tsx> test/daemon-stdin-fixture.ts <home>`，**cwd 必须是包根**
 * （`@/` 的解析走那份 tsconfig 的 `paths`）。
 */
import { startFromArgv } from '@/main.js';

const home = process.argv[2];
if (home === undefined) {
  throw new Error('夹具要一个数据根');
}

const startup = startFromArgv(['--home', home]);
if (process.argv[3] === 'stop-during-startup') {
  process.kill(process.pid, 'SIGTERM');
}
await startup;
