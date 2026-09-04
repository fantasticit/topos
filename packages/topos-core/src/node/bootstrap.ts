/**
 * 引导文件：**数据根在哪**。
 *
 * `AGENT_HOME` 有一个鸡生蛋——配置文档住在它里面，而根的位置本身要可配。
 * 于是这一句话单独落在一个**位置固定**的文件里：`<homedir>/.topos/home.json`，
 * 用 `node:fs` 直读（`DocStore` 要先知道根在哪才建得出来，这一步用不上它）。
 *
 * ## 为什么在 core 而不在某个宿主里
 *
 * 它是**布局契约**，与 `AGENT_HOME_DIRNAME` 同源。此前它只长在命令行那一侧，
 * 桌面宿主完全不知道它的存在：Tauri 起 `topos-host` 时一个参数都不传，
 * host 落到 `~/.topos`，而用户在向导里把数据根设成了别处——两端连目录都不是
 * 同一个，桌面端打开是空的资料库、空的会话列表，尽管字节全在盘上。
 *
 * 留在任一个宿主里，另一个要么抄一份（必然漂移），要么就是现在这样：不知道。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { AGENT_HOME_DIRNAME } from '../scope/home.js';
import { stripBom } from '../store/text.js';

export const BOOTSTRAP_FILENAME = 'home.json';

/** 只给属主读写：它指向的那棵树里全是私有数据，路径本身也没必要给别人看。 */
const OWNER_ONLY = 0o600;

/**
 * 引导文件的内容：**数据根 + 用户名**。
 *
 * 用户名和数据根是同一类事实——"我是谁、我的东西放哪"——两个宿主都要在
 * 开任何东西之前知道它。把它藏进某一个宿主的私有配置里，另一个宿主就只能
 * 落到内置默认，于是两端指向不同的用户目录：命令行看得见会话，桌面端是空的。
 *
 * 两项都可缺：老的引导文件只有 `home`，读出来 `user` 是 `undefined`，
 * 调用方落回自己的默认——降级方向安全。
 */
export interface BootstrapRecord {
  readonly home?: string | undefined;
  readonly user?: string | undefined;
}

export interface BootstrapDeps {
  /** 用户主目录。**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string | undefined;
}

export function bootstrapFile(homedir: string): string {
  return path.join(homedir, AGENT_HOME_DIRNAME, BOOTSTRAP_FILENAME);
}

function homedirOf(deps: BootstrapDeps | undefined): string {
  return deps?.homedir ?? os.homedir();
}

/**
 * 读引导文件里的数据根。
 *
 * 读不到、坏了、字段不是字符串——**一律当作没有**。它只是个默认值，
 * 而一个打不开的宿主没法用来修好它自己的配置。
 */
export function readBootstrap(deps?: BootstrapDeps): BootstrapRecord {
  let raw: string;
  try {
    raw = fs.readFileSync(bootstrapFile(homedirOf(deps)), 'utf8');
  } catch {
    return {};
  }
  try {
    // 这一份是用户会手工改的（"把数据根挪到别的盘"的正路），而 Windows 上改它的
    // 默认方式会加 BOM。理由与范围写在 `../store/text.ts` 上。
    const parsed = JSON.parse(stripBom(raw)) as { home?: unknown; user?: unknown };
    return { home: nonBlank(parsed.home), user: nonBlank(parsed.user) };
  } catch {
    return {};
  }
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/*
 * **这里曾经有 `readBootstrapHome` / `readBootstrapUser` 两个薄包装。**
 *
 * 全仓零调用者（含测试），而命令行那边把同名同签名的两个函数又写了一遍，
 * 理由写的是「`@topos/core` 的转出面越小越好」——那就不该在 core 里也留一份。
 * 要一项就 `readBootstrap(deps).home`。
 */

/**
 * 写引导文件。先建目录再写，权限收到 0600。
 *
 * **合并而不是覆盖**：只改数据根的一次调用不该把用户名抹掉——那会让桌面端
 * 在下一次启动时悄悄退回默认用户目录。
 */
export function writeBootstrap(record: BootstrapRecord, deps?: BootstrapDeps): void {
  const file = bootstrapFile(homedirOf(deps));
  const merged = { ...readBootstrap(deps), ...record };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`, {
    encoding: 'utf8',
    mode: OWNER_ONLY,
  });
  // 文件已存在时 `mode` 不生效（`writeFile` 只在创建时用它），补一次。
  fs.chmodSync(file, OWNER_ONLY);
}
