/**
 * **「起我的是哪一份」——后台服务往端点记录里留下的那三样。**
 *
 * ## 它解决的是哪件事
 *
 * 壳退出时后台服务刻意活下来（定时任务要接着跑），而壳启动时决定"连现有的还是拉一个
 * 新的"，判据此前只有一条：`daemon.json` 够不够得着。够得着就复用，**不管那是哪一版**
 * ——用户换了新包，界面连的仍是旧后台服务，而界面上一个字都不说。
 *
 * ## 为什么不是版本号
 *
 * `HOST_VERSION` 写死 `'0.0.1'`、全仓零消费者。版本号要靠发版纪律才涨，而这个仓库的
 * 纪律已经证明了它不涨；照它比，比出来的永远是"同一版"。
 *
 * 入口文件则是两边都能对**同一个文件系统对象**做的同样一次观测：壳知道自己要执行哪
 * 一份（`Launcher.leading[0]`，打包形态下是 `Resources/sidecar/bin/topos-host.mjs`），
 * 后台服务知道自己是被哪一份起来的（`process.argv[1]`）。换目录路径就变，原地覆盖
 * mtime 就变。**不依赖任何人记得改一个数字。**
 *
 * ## 它挡不住什么
 *
 * 新版原样覆盖上去、且文件系统把 mtime 与大小都保住了的时候判不出来。那时表现退回
 * 今天的样子（复用旧的），不会更糟。**这里不假装判据是完备的。**
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';

/** 一份入口的身份。三样都要——只比路径，原地覆盖就判不出来。 */
export interface LauncherIdentity {
  /** 绝对路径。**壳那边拿到的一定是绝对路径**，这一侧也就必须归一。 */
  readonly entry: string;
  readonly mtimeMs: number;
  readonly size: number;
}

/**
 * 观测这份入口。**说不出就返回 `undefined`，绝不编一份。**
 *
 * 记录里留一份**不存在**的入口比没有这一栏更糟：壳会拿它跟自己那份比，比出"不是同
 * 一份"，于是去停一个其实完全对得上的后台服务。缺席的含义是"这一侧说不出来"；
 * 打包壳自己拿得到入口时，会把它当成尚未支持身份记录的旧版并完成迁移，开发期连入口
 * 都说不出时才保守复用。
 */
export async function launcherIdentityOf(
  entry: string | undefined,
): Promise<LauncherIdentity | undefined> {
  if (entry === undefined || entry.trim() === '') {
    return undefined;
  }
  const absolute = path.resolve(entry);
  try {
    const stats = await stat(absolute);
    if (!stats.isFile()) {
      return undefined;
    }
    return { entry: absolute, mtimeMs: stats.mtimeMs, size: stats.size };
  } catch {
    return undefined;
  }
}
