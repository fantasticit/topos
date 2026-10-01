import { automationControl } from '@topos/plugin-automation/node/control';
/** 组合根注册插件控制面，操作语义由插件拥有。 */
export const builtinControls = [automationControl] as const;
