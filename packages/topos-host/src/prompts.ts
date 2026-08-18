import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **桌面宿主自带的提示词节**所在目录。
 *
 * 为什么在这里而不在 `@topos/core`：core 的基础节是领域无关的运行时事实，它那边
 * 有一条守卫明写着基础节不带人格。而人格属于**部署方**——同一个运行时可以叫别的
 * 名字、对用户用别的口吻，那是装配时的选择，不是运行时的性质。
 *
 * 从本模块位置回推包根，`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`（与 core 的 `BUILTIN_PROMPTS_DIR` 同一手法）。
 * 目录要随包发布：`package.json` 的 `files` 少了它，装完包的宿主就没有人格节，
 * 而**没有任何地方会报错**——模型只是又开始自称"AI 助手"。
 */
export const HOST_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/** 传给 `openWorkspaceContext` 的形态。内置节仍然照常装，这是**追加**不是替换。 */
export const HOST_PROMPT_DIRS = [{ dir: HOST_PROMPTS_DIR }] as const;
