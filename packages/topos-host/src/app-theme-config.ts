/**
 * **桌面外观那一块的装配配置**：主题插件要的四样（数据根、应答通道、外观偏好的读写、
 * 广播），以及"把模型给的那条壁纸引用变成字节"那一段。
 *
 * ## 为什么它不在 `run-wiring.ts` 里
 *
 * 它本来在那儿。搬出来的直接原因是那个文件顶到了 500 行的有效行上限，而这一块是
 * 最好切的一刀：它只服务**一个**能力块，且不碰 `run-wiring.ts` 那条核心纪律
 * （`toolExtensions` / `agentExtensions` / `extensions` / `promptContext` 四个键各只由
 * 那边的一个函数产出）——本文件一个键都不产出，只交一份配置对象给那边的
 * `extensionsOf` 用。
 */
import { readFile, stat } from 'node:fs/promises';

import { resolveWithinWorkspace } from '@topos/core';
import { MAX_HERO_BYTES, type AppThemeConfig, type HeroSource } from '@topos/plugin-app-theme';
import { mediaTypeOf } from '@topos/plugin-image-understanding';

import { readDesktopConfig, writeDesktopConfig } from './desktop-config.js';
import type { WiringInput } from './run-wiring-types.js';

/**
 * 主题那一块要的四样：数据根、应答通道、外观偏好的读写、广播。
 *
 * **外观偏好走端口而不是让插件自己读 `config.json`**：那份文件里还躺着用户名、
 * 上次选中的工作区、要不要自动压缩——主题插件一个都不该认识。端口这一侧的 `write`
 * 是**合并**的（`writeDesktopConfig` 自己就是），于是一次换肤不会把用户调过的字号
 * 悄悄抹回缺省，而那正是「主题与排版正交」唯一会被破坏的方式。
 */
export function appThemeConfig(input: WiringInput): AppThemeConfig {
  const { host } = input;
  return {
    home: host.process.home,
    ask: input.ask,
    signal: input.signal,
    appearance: {
      read: () => readDesktopConfig(host.process.home).appearance ?? {},
      write: (patch) => {
        writeDesktopConfig(host.process.home, { appearance: patch });
      },
    },
    /**
     * 外观真的变了。**界面当场跟着变的唯一出口**——不发这一下，用户得重启客户端
     * 才看得见模型改了什么，而在那之前屏幕上没有任何东西说「改成功了」。
     *
     * 这一行同时是那两条「主题为什么不能做成插件」的理由里第二条的坟墓：
     * 插件发不了进程内广播这件事，在能力块与 core 同进程之后就只是**组合根递一个
     * 回调**而已。
     */
    onApplied: () => {
      host.emitDesktop('appearance');
    },
    hero: heroSourceOf(input),
  };
}

/**
 * 把模型给的那条壁纸引用变成字节。
 *
 * **边界判定走 `resolveWithinWorkspace`**（先 realpath 再词法规范化，软链越不了狱）。
 * 唯一的是**那份实现**，不是这个调用点：同一个函数在 `boundary.ts`（工作区根与主目录
 * 各一次）、`plugin-assets.ts`（插件根）、`summon-avatar.ts`（专家包根）与 core 的
 * `scope/workspace.ts` 都各有调用——它的第一个参数是**任意的根**，名字里的 workspace
 * 只是它第一个调用点的名字。
 *
 * 在这里另写一句 `path.resolve` + `startsWith` 才是那条被反复消灭的形态：视觉那个包
 * 从子进程搬进来时（`ecf426e`）删掉的 157 行里就有它自己那一份；`summon-avatar.ts`
 * 手写的 `realpath` + `startsWith` 又活了一阵，而它与共用那份的差别正好是悬空软链
 * 那一格——链指向包外、目标暂时不存在时，手写那版判成「文件不存在」而不是越界。
 *
 * 媒体类型**以内容为准**（`mediaTypeOf` 按魔数认），不以扩展名为准：一个叫 `.png`
 * 而其实是 WebP 的文件，写进主题目录之后前端拼出来的 data URL 会声明错的类型，
 * 而现象是「壁纸就是不显示」。
 */
function heroSourceOf(input: WiringInput): HeroSource {
  const root = input.workspace.scope.root;
  const resolver = input.host.process.pathResolver;
  return async (ref: string) => {
    // 越界这件事**要抛**：插件那一侧会把它翻成一句说得清的拒绝，
    // 而回 `undefined` 得到的是「读不到那张图」——与「你不许读那儿」不是一回事。
    const at = resolveWithinWorkspace(root, ref, resolver);
    /*
     * **先看大小再读**：这张图要整份进内存、再 base64、再经一次 JSON-RPC 应答。
     * 直接 `readFile` 一个几百 MB 的文件，症状是 sidecar 吃满内存然后被系统杀掉，
     * 而界面上只看到「连接断了」。
     */
    const info = await stat(at);
    if (info.size > MAX_HERO_BYTES) {
      throw new Error(
        `${ref} 有 ${String(info.size)} 字节，超过壁纸上限 ${String(MAX_HERO_BYTES)}：换一张小的。`,
      );
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(at);
    } catch {
      return undefined;
    }
    const mediaType = mediaTypeOf(bytes);
    return mediaType === undefined ? undefined : { bytes, mediaType };
  };
}
