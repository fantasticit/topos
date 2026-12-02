/**
 * 用量读取那一个 control 方法名。单独成文件，是为了让浏览器里的用量界面引得到它，
 * 又不把 control 实现（读日志、读配置，全是 Node 侧的东西）一并打进界面包。
 */
export const CONTEXT_USAGE_METHOD = 'context.usage';

/** 输入框工具条上的用量入口（与清单 `declares.surfaces` 那一条逐字一致，由用例核对）。 */
export const CONTEXT_USAGE_SURFACE = Object.freeze({
  id: 'context-usage',
  capabilityId: 'context-management',
  title: '上下文用量',
  icon: 'database',
  composerTrigger: 'status',
});
