import type { AgentConfig, Tool } from '@topos/core';
import type { PluginRunAttachment } from '@topos/plugin-node-api';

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
