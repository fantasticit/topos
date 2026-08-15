/**
 * 提示词模块对外部世界的两个端口。
 *
 * 提示词正文在 md 文件里（design §9），因此这一层**必须**读文件；而本包 ESLint 禁止
 * `src/` 下 import `node:fs`（豁免只有 `src/store/local/` 与 `src/node/`，design D4）。
 * 所以这里只声明接口，生产实现放 `src/node/prompt-fs.ts`，由组合根装配后传进来。
 *
 * **刻意不提供缺省实现**，理由与 `PathResolver`（`src/scope/paths.ts`）同构：
 * 一个"读不到就返回空"的缺省会让缺失的身份节、安全约束节变成一次静默降级——
 * 装配照常成功，模型却少看了半份提示词，而且没有任何报错。端口必选、缺则装不起来，
 * 是 fail-closed；给个宽容的默认值是 fail-open。
 *
 * 两个端口都**异步**：读提示词发生在装配时（每轮至多一次，且有缓存），
 * 不在任何同步判定的关键路径上，没有理由为它把 Node 的异步 API 同步化。
 */
import type { Disposer } from '../registry/disposer.js';

export interface PromptFileSystem {
  /**
   * 列出目录下的**直接子文件**，返回完整路径（不递归、不含子目录）。
   *
   * 返回完整路径而非文件名，是为了让本模块完全不碰路径拼接——分隔符差异、
   * 相对路径基准这类事情只在适配层出现一次。
   *
   * 目录不存在**必须抛错**，不得返回空数组：见本文件顶部关于 fail-closed 的理由。
   */
  list(dir: string): Promise<readonly string[]>;
  /** 按完整路径读取文本（UTF-8）。 */
  read(path: string): Promise<string>;
}

/** 变更通知只带路径，不带内容——内容一律重新读，避免两条真相。 */
export type PromptChangeListener = (path: string) => void;

/**
 * 目录监听端口（开发期热重载用）。
 *
 * 生产环境**不注入**它：不注入即没有监听、缓存一直有效，提示词在进程生命周期内固定，
 * 这正是线上想要的确定性。热重载是开发期能力，不是运行时特性。
 */
export interface PromptWatcher {
  /** 监听目录内的文件变更；返回撤销句柄（幂等）。 */
  watch(dir: string, onChange: PromptChangeListener): Disposer;
}
