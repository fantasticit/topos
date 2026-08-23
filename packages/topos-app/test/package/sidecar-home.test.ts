/**
 * 开发用的 sidecar 启动器**不许自己算数据根**。
 *
 * ## 这条是被实测逼出来的
 *
 * 数据根的优先级只有一处主人：`@topos/host` 的 `resolveStartup`
 * （`--home` > `TOPOS_HOME` > 引导文件 `~/.topos/home.json` > `~/.topos`）。
 * 而这个 dev 插件曾经自己拼过一份 `process.env.TOPOS_HOME ?? ~/.topos`，
 * 再用 `--home` 显式传下去——**于是它成了优先级最高的那一档，把引导文件整层压掉**。
 *
 * 后果实测过：用户用 `topos init` 把数据根设在别处，命令行看得见三个会话，
 * 桌面端打开却是 `任务 (0)`、空资料库。两边看的根本不是同一棵目录树，
 * 而界面上没有任何东西说得出这件事。
 *
 * 子进程默认继承 `process.env`，所以什么都不传恰恰是对的：`TOPOS_HOME` 照样传得下去，
 * 而引导文件那一层也活了过来。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = readFileSync(path.join(packageRoot, 'vite-plugin-host.ts'), 'utf8');

describe('数据根只有一处主人', () => {
  it('起 sidecar 时不传 `--home`——传了就把宿主自己的优先级整套压掉', () => {
    // 认的是**带引号的参数字面量**：注释里提到这个开关是好事（那是在解释为什么
    // 不传），真正要卡的是它出现在 argv 里。
    expect(source).not.toContain("'--home'");
    expect(source).not.toContain('"--home"');
  });

  it('也不自己拼 `.topos`：抄一份默认值出来，两处迟早给出不同答案', () => {
    expect(source).not.toContain(".topos'");
    expect(source).not.toContain('.topos"');
  });

  /**
   * **"去哪读它写的记录"与"它落在哪个数据根"是同一个问题。**
   *
   * 宿主的就绪通知里没有数据根（`daemonReadyLine` 只给 `ready` / `address` / `port`），
   * 而开发服务器必须知道它才找得到 `<home>/daemon.json` 里那份一次性引导凭据。
   * 这里唯一正确的答案是**去问那一处主人**——照着优先级再拼一遍就是第二份事实，
   * 而上一条用例记着的正是那份事实说错话时的样子。
   */
  it('数据根去问 `resolveStartup`，且喂给它的 argv 是空的——与子进程看到的一字不差', () => {
    expect(source).toContain('resolveStartup');
    expect(source).toContain('resolveStartup([], process.env)');
  });
});
