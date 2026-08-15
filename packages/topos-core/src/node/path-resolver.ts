/**
 * `PathResolver` 的 Node 实现 —— 边界判定唯一的生产装配点。
 *
 * 在它出现之前，`src/scope/` 的路径解析在**生产代码里根本无人能调用**：端口是
 * 必选注入的，而包内没有任何地方能造出一个实现，能用的只有测试里的临时对象。
 * 这不是洁癖问题，是「安全模块存在但接不上」。
 *
 * 为什么不放进 `src/store/local/`：realpath / readlink 是**路径解析**，不是持久化。
 * 塞进去会让「store 是唯一碰盘的地方」这句话变成谎话，还会逼 `src/scope/`
 * 反向依赖 `src/store/`——一个只想问「这个软链指向哪」的模块没有理由拖进整套存储。
 *
 * 两个端口都用**同步**调用：边界判定处在每一次文件访问的关键路径上，
 * 异步化会把它传染成异步，而调用方（沙箱策略、工具前置检查）大多是同步判定点。
 */
import { readlinkSync, realpathSync } from 'node:fs';

import type { PathResolver } from '../scope/paths.js';

/**
 * 装配 Node 版解析器。
 *
 * `realpathSync.native` 而非 `realpathSync`：前者直接走系统调用，
 * 后者是 JS 侧的实现，两者在软链与大小写处理上并不总是一致——
 * 边界判定要采信的是**内核看到的事实**。
 *
 * 返回值冻结：端口一旦被换成「原样返回」的实现，所有软链防护就静悄悄地全没了。
 */
export function createNodePathResolver(): PathResolver {
  return Object.freeze({
    realpath: (target: string) => realpathSync.native(target),
    readlink: (target: string) => readlinkSync(target),
  });
}
