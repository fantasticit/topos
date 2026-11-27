import type { PluginControlContext } from './index.js';

export interface PluginControlContribution {
  readonly api: 'topos.platform-control.v1';
  readonly modelSlots?: readonly string[] | undefined;
  readonly methods: readonly string[];
  readonly dataScope?: 'user' | undefined;
  handle(
    context: PluginControlContext,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown>;
}

export function controlContribution(
  methods: readonly string[],
  handle: PluginControlContribution['handle'],
  options: Pick<PluginControlContribution, 'dataScope' | 'modelSlots'> = {},
): PluginControlContribution {
  return Object.freeze({
    api: 'topos.platform-control.v1',
    methods: Object.freeze([...methods]),
    ...(options.modelSlots === undefined
      ? {}
      : { modelSlots: Object.freeze([...options.modelSlots]) }),
    handle,
    ...(options.dataScope === undefined ? {} : { dataScope: options.dataScope }),
  });
}
