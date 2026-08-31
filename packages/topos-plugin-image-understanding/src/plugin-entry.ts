/** 独立发行入口与静态目录共用同一份注册实现。 */
export { IMAGE_UNDERSTANDING_BUILTIN_PLUGIN as definition } from './builtin-plugin.js';
import { IMAGE_UNDERSTANDING_BUILTIN_PLUGIN } from './builtin-plugin.js';
export const activate = IMAGE_UNDERSTANDING_BUILTIN_PLUGIN.activate;
