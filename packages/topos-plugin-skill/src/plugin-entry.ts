/** 独立发行入口与静态目录共用同一份注册实现。 */
export { SKILL_BUILTIN_PLUGIN as definition } from './builtin-plugin.js';
import { SKILL_BUILTIN_PLUGIN } from './builtin-plugin.js';
export const activate = SKILL_BUILTIN_PLUGIN.activate;
