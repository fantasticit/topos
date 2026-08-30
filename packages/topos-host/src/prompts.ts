import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_ORIGIN } from '@topos/core';

/** 部署人格属于宿主；插件提示词只从统一 registrar 收集。 */
export const HOST_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);
export const HOST_PROMPT_DIRS = [{ dir: HOST_PROMPTS_DIR, origin: CORE_ORIGIN }] as const;
