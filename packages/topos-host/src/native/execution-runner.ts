import type { ProcessRunner } from '@topos/core';
import type { ToposHost } from '../host.js';
import { assertRestartAllowed, registerRestartParticipant } from '../restart-readiness.js';
import {
  readExecutionResources,
  resourceEnvironment,
  watchExecutionResources,
} from './resource-policy.js';

/** 组合根装配到真实命令执行接缝；并发排队期间可以取消，不启动替代进程。 */
export function createExecutionRunner(
  runner: ProcessRunner,
  hostOf: () => ToposHost,
): ProcessRunner {
  let installed = false;
  let active = 0;
  const waiting = new Set<() => void>();
  const wake = () => {
    for (const notify of waiting) {
      notify();
    }
    waiting.clear();
  };
  return {
    async run(request) {
      const host = hostOf();
      if (!installed) {
        registerRestartParticipant(host, 'native-command-runner', {
          coverage: 'background',
          read: async () => (active > 0 || waiting.size > 0 ? ['commands-active'] : []),
          prepare: async () => () => undefined,
        });
        watchExecutionResources(host, wake);
        installed = true;
      }
      let policy = await readExecutionResources(host);
      while (policy.maxConcurrentCommands !== null && active >= policy.maxConcurrentCommands) {
        request.signal?.throwIfAborted();
        await new Promise<void>((resolve, reject) => {
          const ready = () => {
            request.signal?.removeEventListener('abort', abort);
            resolve();
          };
          const abort = () => {
            waiting.delete(ready);
            reject(request.signal?.reason);
          };
          waiting.add(ready);
          request.signal?.addEventListener('abort', abort, { once: true });
          if (request.signal?.aborted) {
            abort();
          }
        });
        policy = await readExecutionResources(host);
      }
      request.signal?.throwIfAborted();
      assertRestartAllowed(host);
      active++;
      try {
        const argv =
          policy.priority === 'normal' || process.platform === 'win32'
            ? request.argv
            : ['/usr/bin/nice', '-n', policy.priority === 'low' ? '10' : '19', ...request.argv];
        return await runner.run({
          ...request,
          argv,
          env: resourceEnvironment(policy, request.env),
        });
      } finally {
        active--;
        wake();
      }
    },
  };
}
