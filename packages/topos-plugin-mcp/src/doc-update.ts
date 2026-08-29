import type { DocStore } from '@topos/core';

type DocUpdateQueue = <T>(task: () => Promise<T>) => Promise<T>;
const updateQueues = new WeakMap<DocStore, DocUpdateQueue>();

export function queueMcpDocUpdate<T>(docs: DocStore, task: () => Promise<T>): Promise<T> {
  let queue = updateQueues.get(docs);
  if (queue === undefined) {
    let tail: Promise<unknown> = Promise.resolve();
    queue = <U>(nextTask: () => Promise<U>): Promise<U> => {
      const next = tail.then(nextTask, nextTask);
      tail = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    };
    updateQueues.set(docs, queue);
  }
  return queue(task);
}
