import type { AgentConfig, Tool } from '@topos/core';
import type { PluginIdentity, PluginRunAttachment } from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';

export interface ActivePluginRunAttachments {
  readonly config: Readonly<Partial<AgentConfig>>;
  ready(agent: { readonly tools: readonly Tool[] }, config: AgentConfig): Promise<void>;
  close(): Promise<void>;
}

export async function closePluginRunAttachmentErrors(
  attachments: readonly PluginRunAttachment[],
): Promise<readonly unknown[]> {
  const errors: unknown[] = [];
  for (const attachment of [...attachments].reverse()) {
    try {
      await attachment.close();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

function sameIdentity(left: PluginIdentity, right: PluginIdentity): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
}

/**
 * 把附件绑到产出它的精确插件代际：进入 draining 就立即收场，
 * 正常运行收场与 drain 交错时也只会物理释放一次。
 */
function managePluginRunAttachmentGeneration(
  stopDrain: () => void,
  attachment: PluginRunAttachment,
): PluginRunAttachment {
  let readyOperation: Promise<void> | undefined;
  let closeOperation: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closeOperation ??= (async () => {
      stopDrain();
      if (readyOperation !== undefined) {
        try {
          await readyOperation;
        } catch {
          // ready 的主错误由调用者保留；这里仍必须执行清理。
        }
      }
      await attachment.close();
    })();
    return closeOperation;
  };
  return Object.freeze({
    ...attachment,
    close,
    ...(attachment.ready === undefined
      ? {}
      : {
          async ready(...args: Parameters<NonNullable<PluginRunAttachment['ready']>>) {
            readyOperation = Promise.resolve(attachment.ready?.(...args));
            await readyOperation;
          },
        }),
  });
}

export async function acquirePluginRunAttachmentGeneration(
  registry: PluginContributionRegistry | undefined,
  plugin: PluginIdentity,
  acquire: () => PluginRunAttachment | Promise<PluginRunAttachment>,
): Promise<PluginRunAttachment> {
  let attachment: PluginRunAttachment | undefined;
  let settleAcquisition!: () => void;
  const acquisitionSettled = new Promise<void>((resolve) => {
    settleAcquisition = resolve;
  });
  let stopDrain = (): void => undefined;
  stopDrain =
    registry?.onDrain(async (draining) => {
      if (sameIdentity(draining, plugin)) {
        await acquisitionSettled;
        await attachment?.close();
      }
    }) ?? stopDrain;
  try {
    const acquired = await Promise.resolve(acquire());
    attachment = managePluginRunAttachmentGeneration(stopDrain, acquired);
    return attachment;
  } catch (error) {
    stopDrain();
    throw error;
  } finally {
    settleAcquisition();
  }
}

/** ready 与 close 共用一条终结事务；任何交错都只物理释放一次。 */
export function managePluginRunAttachments(
  config: Readonly<Partial<AgentConfig>>,
  attachments: readonly PluginRunAttachment[],
): ActivePluginRunAttachments {
  let state: 'open' | 'readying' | 'ready' | 'closing' | 'closed' = 'open';
  let readyOperation: Promise<void> | undefined;
  let closeOperation: Promise<readonly unknown[]> | undefined;
  const closeOnce = (): Promise<readonly unknown[]> => {
    closeOperation ??= (async () => {
      state = 'closing';
      const errors = await closePluginRunAttachmentErrors(attachments);
      state = 'closed';
      return errors;
    })();
    return closeOperation;
  };
  const closeAndReport = async (): Promise<void> => {
    const errors = await closeOnce();
    if (errors.length > 0) {
      throw new AggregateError(errors, `插件运行附件释放失败：${String(errors.length)} 项。`);
    }
  };
  return Object.freeze({
    config,
    async ready(
      agent: { readonly tools: readonly Tool[] },
      finalConfig: AgentConfig,
    ): Promise<void> {
      if (state === 'closed' || state === 'closing') {
        throw new Error('PLUGIN_RUN_ATTACHMENTS_CLOSED');
      }
      if (state !== 'open') {
        throw new Error('PLUGIN_RUN_ALREADY_READY');
      }
      state = 'readying';
      readyOperation = (async () => {
        try {
          for (const attachment of attachments) {
            await attachment.ready?.(agent, finalConfig);
          }
          state = 'ready';
        } catch (error) {
          const rollbackErrors = await closeOnce();
          if (rollbackErrors.length > 0) {
            throw new AggregateError(
              [error, ...rollbackErrors],
              `插件运行附件就绪失败，且回滚期间发生 ${String(rollbackErrors.length)} 个错误。`,
              { cause: error },
            );
          }
          throw error;
        }
      })();
      await readyOperation;
    },
    async close(): Promise<void> {
      if (state === 'closed') {
        return;
      }
      if (readyOperation !== undefined && (state === 'readying' || state === 'closing')) {
        try {
          await readyOperation;
        } catch {
          return;
        }
      }
      await closeAndReport();
    },
  });
}
