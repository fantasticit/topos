import type { UiActivation } from '@topos/ui-extension';
export const owner = '@topos/plugin-workflow';
export { presentation } from './presentation.js';
export { WorkflowGrid } from './WorkflowGrid.js';

/** 流程实例是工作项树，不额外制造第二套执行记录。 */
export const activateUi: UiActivation = () => undefined;
