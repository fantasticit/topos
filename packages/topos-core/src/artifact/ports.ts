/**
 * 产物层消费的端口。
 *
 * 一律按**消费者的需要裁剪**既有端口，而不是新开一个：产物读的就是 agent 看得见的
 * 那个工作区文件系统（`WorkspaceFs`），写回去的也是它。另起一个端口会立刻出现
 * 「两个工作区文件系统」，而它们迟早会指向不同的地方。裁剪的先例见
 * `scope/workspace.ts` 的 `ScopeDocStore`。
 */
import type { BlobStore } from '../store/types.js';
import type { WorkspaceFs } from '../tools/ports.js';

/**
 * 产物需要的工作区文件能力：**按字节**读写，加上目录枚举。
 *
 * 不含 `readFile` / `writeFile`：那两个走 UTF-8，而快照要求逐字节一致。
 */
export type ArtifactFs = Pick<WorkspaceFs, 'readBytes' | 'writeBytes' | 'listFiles' | 'exists'>;

/** 产物写入内容寻址存储时用到的部分。 */
export type ArtifactBlobWriter = Pick<BlobStore, 'put'>;

/** 产物取回内容时用到的部分。 */
export type ArtifactBlobReader = Pick<BlobStore, 'get' | 'stat'>;
