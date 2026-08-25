/**
 * **系统通知这条路，壳这一侧要真的通。**
 *
 * 界面那一侧（`@topos/app` 的 `notify.ts`）会去 `invoke('plugin:notification|notify')`。
 * 那次调用要成立，壳必须做两件事，**缺任何一件都不报错、只是没有通知**：
 *
 *  1. 注册通知插件（`tauri_plugin_notification::init()`）；
 *  2. 在能力清单里授予 `notification:default`。
 *
 * 少了 ①，invoke 抛「找不到命令」；少了 ②，抛「权限未授予」。而界面那一侧**按设计
 * 会咽掉这个异常**并退到浏览器 `Notification`（在 WKWebView 里同样没有）——
 * 于是最终形态是「一条通知都没有，日志里干干净净」。这就是本用例存在的理由。
 *
 * 判据落在**配置事实**上（依赖在不在、插件注册没、权限授没授），不跑真窗口：
 * 起一个真 Tauri 窗口来验一条通知，在无头环境里做不到。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const tauriDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri');

function read(...segments: string[]): string {
  return readFileSync(path.join(tauriDir, ...segments), 'utf8');
}

describe('通知能力', () => {
  it('依赖在 Cargo.toml 里', () => {
    expect(read('Cargo.toml')).toMatch(/tauri-plugin-notification\s*=/);
  });

  it('插件在 run() 里注册了——不注册的话那个命令根本不存在', () => {
    expect(read('src', 'lib.rs')).toContain('tauri_plugin_notification::init()');
  });

  it('能力清单里授予了 notification', () => {
    const capabilities = JSON.parse(read('capabilities', 'default.json')) as {
      permissions: string[];
    };

    expect(capabilities.permissions).toContain('notification:default');
  });

  /**
   * **不许顺手把面开大。** 能力清单是这个壳唯一的权限边界，加一条通知不该变成
   * 加一整片。这条钉住清单仍然只有那几项——自绘标题栏所需的四项窗口权限也在此
   * 明确报备，多出其它任何一项都必须让这条用例变红。
   */
  it('没有顺带放开别的权限', () => {
    const capabilities = JSON.parse(read('capabilities', 'default.json')) as {
      permissions: string[];
    };

    expect([...capabilities.permissions].sort()).toEqual(
      [
        'core:default',
        'core:window:allow-close',
        'core:window:allow-minimize',
        'core:window:allow-start-dragging',
        'core:window:allow-toggle-maximize',
        'dialog:default',
        'notification:default',
        'updater:default',
      ].sort(),
    );
  });
});
