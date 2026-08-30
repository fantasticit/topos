/** 独立发行入口与静态目录共用同一份注册实现。 */
export { MEMORY_BUILTIN_PLUGIN as definition } from './node/builtin-plugin.js';
import { MEMORY_BUILTIN_PLUGIN } from './node/builtin-plugin.js';
export const activate = MEMORY_BUILTIN_PLUGIN.activate;
