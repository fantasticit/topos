/** 实例记忆公开契约；持久化与来源鉴权由 Node 所有者实现。 */
export {
  MEMORY_INSTANCE_METHODS,
  MEMORY_INSTANCE_CONFIG_KEY,
  instanceMemoryControl,
  instanceMemoryForSession,
  instanceMemoryDirOf,
  createInstanceMemoryRepository,
  type MemoryInstanceScope,
  type MemoryInstanceBinding,
} from './node/instance-memory.js';
