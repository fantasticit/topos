/**
 * 确认闸在 `subagent_start` 描述里的指纹。
 *
 * `subagent-tools.test.ts`（没有 `ask`）与 `subagent-dispatch-confirm.test.ts`（有 `ask`）
 * 各守一半：前者一个都不许出现，后者至少出现一个。共用同一张表，任一边改措辞另一边跟着红。
 */
export const DISPATCH_CONFIRM_WORDS = ['确认', '同意'] as const;
