/** `@topos/plugin-memory/node`：只在 Node 组合根装配的跨进程写协调实现。 */
export { MEMORY_BUILTIN_PLUGIN } from './builtin-plugin.js';
export { runMemoryControl, MEMORY_METHODS } from './control.js';
export {
  createFileMemoryMutationCoordinator,
  type FileMemoryMutationCoordinatorOptions,
} from './mutation-coordinator.js';
