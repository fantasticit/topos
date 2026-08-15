/**
 * 提示词两个端口的 Node 实现 —— 它们的唯一生产装配点。
 *
 * 为什么不放进 `src/store/local/`：提示词目录是**输入**，不是 AGENT_HOME 里的持久化状态。
 * 它可能来自安装目录、工作区、插件包，只读、不由运行时写入。把它塞进 store 会让
 * "store 是 AGENT_HOME 的持久化接缝"这句话失去边界，也会逼 `src/prompt/` 反向依赖
 * 整套存储——一个只想读几份 md 的模块没有理由拖进分片、序号与 blob。
 *
 * 本层只做最薄的转接：不吞错、不补默认值。目录不存在时 `ENOENT` 原样抛出，
 * 因为"少了一个提示词目录"必须是一次响亮的失败，而不是一份少了半截的系统提示词。
 */
import { readFile, readdir, watch as watchFs } from 'node:fs';
import path from 'node:path';

import type { PromptChangeListener, PromptFileSystem, PromptWatcher } from '../prompt/ports.js';
import type { Disposer } from '../registry/disposer.js';
import { createDisposer } from '../registry/disposer.js';

function listFiles(dir: string): Promise<readonly string[]> {
  return new Promise((resolve, reject) => {
    readdir(dir, { withFileTypes: true }, (error, entries) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(
        entries
          .filter((entry) => entry.isFile())
          .map((entry) => path.join(dir, entry.name))
          .sort(),
      );
    });
  });
}

function readText(target: string): Promise<string> {
  return new Promise((resolve, reject) => {
    readFile(target, 'utf8', (error, contents) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(contents);
    });
  });
}

/** 装配 Node 版提示词文件端口。返回值冻结：端口被换成"永远返回空"就等于关掉半份提示词。 */
export function createNodePromptFileSystem(): PromptFileSystem {
  return Object.freeze({
    list: listFiles,
    read: readText,
  });
}

/**
 * 装配 Node 版目录监听端口（开发期热重载用）。
 *
 * **只监听目录本身，不递归**：提示词按 design §9 的布局是平铺的 `prompts/*.md`，
 * 而递归监听在各平台上的支持度与语义并不一致（Linux 上的递归监听是较晚才有的能力）。
 * 与其提供一个在某些平台上悄悄失效的能力，不如把范围说清楚。
 *
 * 监听失败不降级为静默：`fs.watch` 的错误交给调用方的 `onError`（缺省不吞，
 * 由 error 事件冒泡到进程）——热重载"看起来开着其实没开"比没有热重载更费时间。
 *
 * **装载是异步的，本函数返回不代表已经开始监听。** macOS 上目录监听走 FSEvents，
 * 而 libuv 的 `FSEventStreamStart` 发生在另一条 CFRunLoop 线程上，`fs.watch()`
 * 不等它完成；FSEvents 又只报 `kFSEventStreamEventIdSinceNow` 之后的事件。
 * 于是「装上监听之后立刻发生」的那一次改动可能整个丢掉，且不会补发。
 * `fs.watch` 没有可等的 ready 事件，这个窗口消除不掉——好在热重载是开发期的
 * 尽力而为能力：丢掉的那次改动会被下一次改动带出来，而缓存本就允许略微陈旧。
 * 真正需要确定性的是生产，而生产根本不装监听。
 */
export function createNodePromptWatcher(): PromptWatcher {
  return Object.freeze({
    watch(dir: string, onChange: PromptChangeListener): Disposer {
      const watcher = watchFs(dir, { persistent: false }, (_event, filename) => {
        onChange(filename === null ? dir : path.join(dir, filename.toString()));
      });
      return createDisposer(() => watcher.close());
    },
  });
}
