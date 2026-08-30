import type { UiContribution, UiMountHandle, UiServicesFactory } from '@topos/ui-extension';

type MountedContribution = Pick<UiContribution, 'owner' | 'id' | 'mount'>;

/** 挂载身份与输入分离；流式数据更新不能释放插件局部状态。 */
export function createUiMountController(
  node: HTMLElement,
  contribution: MountedContribution,
  services: UiServicesFactory | undefined,
  onFailure: () => void,
) {
  let mounted = false;
  let failed = false;
  let previousInput: unknown;
  let handle: UiMountHandle | undefined;
  const cleanups: (() => void)[] = [];
  const dispose = (): void => {
    mounted = false;
    handle = undefined;
    for (const cleanup of cleanups.splice(0).reverse()) {
      try {
        cleanup();
      } catch (error) {
        node.dataset.pluginCleanupReason = String(error);
      }
    }
  };
  const mount = (input: unknown): void => {
    const result = contribution.mount(node, input, {
      owner: contribution.owner,
      services: services?.(contribution.owner) ?? {},
      onDispose: (cleanup) => cleanups.push(cleanup),
    });
    if (typeof result === 'function') {
      cleanups.push(result);
    } else if (result !== undefined) {
      handle = result;
      cleanups.push(() => result.dispose());
    }
    mounted = true;
  };
  return {
    dispose,
    update(input: unknown): void {
      if (failed) {
        return;
      }
      if (mounted && Object.is(input, previousInput)) {
        return;
      }
      previousInput = input;
      try {
        if (mounted && handle !== undefined) {
          handle.update(input);
        } else {
          if (mounted) {
            dispose();
          }
          mount(input);
        }
      } catch (error) {
        failed = true;
        node.dataset.pluginMountFailed = 'true';
        node.dataset.pluginMountReason = String(error);
        if (cleanups.length === 0) {
          node.replaceChildren();
        }
        dispose();
        onFailure();
      }
    },
  };
}
