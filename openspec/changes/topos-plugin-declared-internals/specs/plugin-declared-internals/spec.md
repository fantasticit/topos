# plugin-declared-internals 规格

## 要求：平台不含插件词

- 平台资产（core/host 的提示词 md、`INTERNAL_JARGON_WORDS`、`runtime-access.ts` 的静态理由）不得出现
  任何随仓 manifest 声明过的 `internalTerms` 或 `storage[].purpose`。

## 要求：manifest 声明

- `declares.storage[]` 与 `declares.internalTerms[]` 可缺省，缺省为空。
- 非法声明（超长、含标点、未知 scope、重复、超出数量上限、`dataDir` 形状非法）在解析期被拒，信息指出字段路径。
- 使用新键而 `protocol` 低于 `1.1` 的清单被拒。

## 要求：汇总

- 只汇总传入的已启用插件；顺序确定（插件 id 字典序，再声明序）；跨插件重复词去重。
- 插件停用后，下一轮的汇总结果不含它的词与用途。

## 场景：受保护目录提示

- 无任何声明：回执为「这里是会话日志与插件数据的存放处，不可写。」
- 启用 work 与 artifact：回执含二者的 purpose，且仍含「插件数据」。
- 停用 work 后再触发：回执不含 work 的 purpose。
- 超过 6 项：截断并以「等」收尾。
- 路径落在 `users/` 之外的其他保护条目：回执与现状逐字相同。

## 场景：人设

- 无声明：人设正文中「内部结构（…）」只含平台词，且无多余顿号。
- subagent 与 work 启用：清单含其 internalTerms。
- 停用 subagent：下一次 `system.prompt` 事件正文不含「子代理」，`promptHash` 与停用前不同，且可由
  `promptHashOf(text, sections)` 复算。

## 场景：日志可重建

- 任一时刻的 `system.prompt.text` 即模型所见全文；回放 `session/derive.ts` 的投影不添加任何内容。

## 要求：裁决（2026-10-16）

- 「产物」是平台通用词，指任务产出的文件，允许出现在 core 提示词里，且不作为与工作区并列的去处。
- 内部词取术语表「不要写」一列，由对应插件在 `internalTerms` 声明（design §9）。
