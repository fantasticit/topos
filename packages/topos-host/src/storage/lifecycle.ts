import type { ProcessContext } from '@topos/core';
const stopping = new WeakSet<ProcessContext>();
export function stopStorageMutations(runtime: ProcessContext): void {
  stopping.add(runtime);
}
export function storageMutationsStopped(runtime: ProcessContext): boolean {
  return stopping.has(runtime);
}
