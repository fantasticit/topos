/**
 * 提示词接缝的选择与包自带基础节的位置（seam 三角色里的 **Service Provider** 侧）。
 *
 * 与 `storage.ts` 同构：按配置挑一个提供方，选择器不出包。区别只有一处——
 * 提示词有**两个**端口，而第二个（目录监听）刻意可以不装：
 *
 * > **注入监听器才有热重载；不注入则缓存长期有效。**
 *
 * 因此缺省是 `'none'`。这不是"忘了开"，而是线上要的确定性：提示词在整个进程
 * 生命周期内固定，重放一次运行时拿到的就是当时那份。热重载是开发期能力，
 * 由配置显式打开（`'node'`），代码里因此不存在任何"当前是不是开发环境"的判断——
 * 那种判断从来测不出来。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createNodePromptFileSystem, createNodePromptWatcher } from '../node/index.js';
import type { PromptFileSystem, PromptWatcher } from '../prompt/index.js';

import { CompositionError } from './errors.js';

/**
 * 包自带的领域无关基础节所在目录（design §9 末段）。
 *
 * 从本模块位置回推包根：`src/composition/` 与 `dist/composition/` 到包根都是两级，
 * 源码跑测试与产物跑生产因此指向同一个 `prompts/`。目录随包发布（`package.json`
 * 的 `files` 含它），不自带会让每个宿主各写一套安全约束节且质量参差。
 */
export const BUILTIN_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'prompts',
);

/**
 * 专家可选节目录。`PromptFileSystem.list` 不递归，主目录读不到这里。
 * 只有被 `expert.promptSections` 点名的节才参与装配。
 */
export const BUILTIN_OPTIONAL_PROMPTS_DIR = path.join(BUILTIN_PROMPTS_DIR, 'optional');

/** 文件端口的配置形态：内置名，或直接给一个实现。 */
export type PromptFileSystemSelector = 'node' | PromptFileSystem;

/** 监听端口的配置形态。`'none'` 即不装监听——缺省，也是生产该用的值。 */
export type PromptWatcherSelector = 'none' | 'node' | PromptWatcher;

function isFileSystem(value: unknown): value is PromptFileSystem {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as PromptFileSystem).list === 'function'
  );
}

function isWatcher(value: unknown): value is PromptWatcher {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as PromptWatcher).watch === 'function'
  );
}

/**
 * 选出文件端口。未知的名字在**装配时**抛错，理由同 `selectStorageProvider`：
 * 配置来自 JSON 或环境变量，类型系统挡不住，而"跑到第一次装配提示词才发现端口没接上"
 * 意味着模型已经在少半份提示词的情况下开工了。
 */
export function selectPromptFileSystem(
  selector: PromptFileSystemSelector = 'node',
): PromptFileSystem {
  if (selector === 'node') {
    return createNodePromptFileSystem();
  }
  if (isFileSystem(selector)) {
    return selector;
  }
  throw new CompositionError(
    'UNKNOWN_PROMPT_PROVIDER',
    `未知的提示词文件端口：${JSON.stringify(selector)}；内置只有 'node'，` +
      '其余请传入实现了 PromptFileSystem 的对象。',
  );
}

/** 选出监听端口。缺省 `'none'` —— 不注入即没有热重载，见本文件顶部。 */
export function selectPromptWatcher(
  selector: PromptWatcherSelector = 'none',
): PromptWatcher | undefined {
  if (selector === 'none') {
    return undefined;
  }
  if (selector === 'node') {
    return createNodePromptWatcher();
  }
  if (isWatcher(selector)) {
    return selector;
  }
  throw new CompositionError(
    'UNKNOWN_PROMPT_PROVIDER',
    `未知的提示词监听端口：${JSON.stringify(selector)}；内置只有 'none' 与 'node'，` +
      '其余请传入实现了 PromptWatcher 的对象。',
  );
}
