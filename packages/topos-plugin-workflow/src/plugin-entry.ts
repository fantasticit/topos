import { WORKFLOW_BUILTIN_PLUGIN } from './node/builtin-plugin.js';

/** 动态发现与静态目录使用同一个插件模块。 */
export const activate = WORKFLOW_BUILTIN_PLUGIN.activate;
