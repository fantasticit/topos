import type { PluginControlContext } from './index.js';
export interface PluginControlContribution {
  readonly api: 'topos.platform-control.v1';
  readonly methods: readonly string[];
  readonly dataScope?: 'user' | undefined;
  handle(
    context: PluginControlContext,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown>;
}
