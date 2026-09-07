import { resolveThinking, type ThinkingConfig } from '@topos/core/thinking';

/** 配置刷新后保留原选择，由用户修正；提交前与宿主使用同一校验规则。 */
export function thinkingSelectionError(
  config: ThinkingConfig | undefined,
  selected: string | undefined,
  invalid: boolean | undefined,
): string | undefined {
  if (invalid === true) {
    return '思考配置无效。请打开模型设置重新配置后发送。';
  }
  if (config === undefined || config.kind === 'fixed') {
    return undefined;
  }
  try {
    resolveThinking(config, selected);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : '思考选项不可用。请重新选择后发送。';
  }
}
