/**
 * 用例夹具：一个临时数据根，加一份**盘上的**外观偏好。
 *
 * ## 为什么这里要真的落一个文件，而不是一个内存对象
 *
 * 本包收的是一个 `AppearancePort`，真实实现在桌面宿主那边（`readDesktopConfig` /
 * `writeDesktopConfig`）。用例给一个内存对象当然更快，但那样就测不到**这个端口
 * 的约定本身**——`write` 是合并的，只带这次要改的项，别的原样留着。
 *
 * 那条约定不是细节：一次换肤把用户调过的字号悄悄抹回缺省，正是「主题与排版正交」
 * 这件事唯一会被破坏的方式，而它不报错。所以夹具照着真实现的语义写一份**同样是
 * 合并的**落盘端口，用例据此断言得出「换主题之后字号还在」。
 */
import fs from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { AppearancePort, AppearanceSettings } from '@/config.js';

export async function tempHome(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'topos-app-theme-'));
}

function configFile(home: string): string {
  return path.join(home, 'desktop', 'config.json');
}

/** 读盘上那份外观偏好。读不到、坏了一律当作没配——与真实现同一条。 */
export function readAppearance(home: string): AppearanceSettings {
  try {
    const parsed = JSON.parse(fs.readFileSync(configFile(home), 'utf8')) as {
      appearance?: AppearanceSettings;
    };
    return parsed.appearance ?? {};
  } catch {
    return {};
  }
}

/** **合并**，不是覆盖。整份覆盖的话，一次换肤会把用户调过的字号抹掉。 */
export function writeAppearance(home: string, patch: AppearanceSettings): void {
  const file = configFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const merged = { appearance: { ...readAppearance(home), ...patch } };
  fs.writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
}

/** 交给 `createAppThemeTools` 的那个端口。 */
export function filePort(home: string): AppearancePort {
  return {
    read: () => readAppearance(home),
    write: (patch) => {
      writeAppearance(home, patch);
    },
  };
}
