import { SURFACES } from './browser.js';
import { createImageEditControl, IMAGE_EDIT_METHODS } from './edit-control.js';
import { IMAGE_EDIT_SLOT, IMAGE_EDIT_TOOL } from './edit-adapter.js';
import { imageEditToolExtension } from './runtime.js';
import {
  ownerBoundModelToolExtensionContribution,
  type PluginLifecycleContribution,
  type PluginPeerAccess,
  type PluginRegistrar,
  type PluginScopeContext,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import {
  IMAGE_DELIVERED_EVENT_TYPE,
  IMAGE_GENERATED_EVENT_TYPE,
  imageDeliveredReplayEntry,
  imageGeneratedReplayEntry,
} from './events.js';
import { IMAGE_GENERATION_MODEL_SLOT, imageGenerationToolExtension } from './runtime.js';
import { IMAGE_GENERATION_TOOL_NAME } from './types.js';

/** 声明在清单 `declares.lifecycles` 里的那一项。 */
export const IMAGE_DELIVERY_LIFECYCLE = 'image-delivery';

/**
 * 对等调用端口只在作用域上下文里签发，工具扩展拿不到它。这里在用户作用域打开时记下，
 * 关闭时撤掉；工具按本次运行所属用户取用。端口按本插件这一代签发，换代即整份重建。
 */
function peerLifecycle(peers: Map<string, PluginPeerAccess>): PluginLifecycleContribution {
  return Object.freeze({
    openUser(context: PluginScopeContext<'user'>) {
      const userId = context.scope.assertActive().id;
      if (context.peers !== undefined) {
        peers.set(userId, context.peers);
      }
      return {
        close() {
          peers.delete(userId);
        },
      };
    },
  });
}

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const peers = new Map<string, PluginPeerAccess>();

    registrar.register('lifecycle', IMAGE_DELIVERY_LIFECYCLE, peerLifecycle(peers));
    // 写进会话日志的两种事件：展示判定在写入时封存，这里只登记诊断页的通用条目。
    registrar.register('event', IMAGE_GENERATED_EVENT_TYPE, {
      replayEntry: imageGeneratedReplayEntry,
    });
    registrar.register('event', IMAGE_DELIVERED_EVENT_TYPE, {
      replayEntry: imageDeliveredReplayEntry,
    });
    registrar.register(
      'tool',
      IMAGE_GENERATION_TOOL_NAME,
      ownerBoundModelToolExtensionContribution(IMAGE_GENERATION_MODEL_SLOT.key, (binding) =>
        imageGenerationToolExtension(binding, (userId) => peers.get(userId)),
      ),
    );
    registrar.register(
      'tool',
      IMAGE_EDIT_TOOL,
      ownerBoundModelToolExtensionContribution(IMAGE_EDIT_SLOT, (binding) =>
        imageEditToolExtension(binding, (userId) => peers.get(userId)),
      ),
    );
    const editControl = createImageEditControl();
    for (const method of IMAGE_EDIT_METHODS) {
      registrar.register('control', method, editControl);
    }
    registrar.register('surface', SURFACES[0].id, {
      definition: SURFACES[0],
      entry: 'dist/surface-app/embedded.js',
      export: 'mountImageEditor',
    });
  },
});

export default plugin;
