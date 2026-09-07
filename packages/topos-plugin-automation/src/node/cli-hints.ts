export const AUTOMATION_CREATE_HINT_LINES: readonly string[] = [
  '新建定时任务请在会话中直接向模型提出，例如：',
  'topos run "每天九点把昨天的进展汇总发给我"',
];

/** 接在一句话后面时用的那一份。**由上面那张表拼出来，不另写。** */
export const AUTOMATION_CREATE_HINT = AUTOMATION_CREATE_HINT_LINES.join('');
