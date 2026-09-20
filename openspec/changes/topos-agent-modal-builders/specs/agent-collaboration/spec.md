# 规格：Agent 那一档只列 Agent

## MODIFIED Agent 那一档不列运行时

Agent 那一档列随应用提供的与本工作区自建的 Agent，**同一片卡片网格、不分节**。
运行时只出现在「Agent 运行时」那一档。

## MODIFIED 创建流程走弹窗

「添加 Agent」与「组建 Agent 小队」在弹窗中完成，身后那一屏与页签保持可见。

## REMOVED 「本工作区」那张表

自建 Agent 的编辑与删除收进卡片的详情弹窗。

## ADDED 运行时的影子按结构判，不按文案判

一份自建 Agent 档案在 Agent 那一档上**不列出来**，当且仅当：运行方式是本机命令行、
`expert` 与 `id` 逐字相同、且 `id` 以 `local-<provider>` 开头。判据不读显示名与描述。
存量文件不迁移、不删除。

## ADDED 页标题由应用工作栏一处出

含 `layout: 'workbench'` 在内，每一页的标题都由 `AppWorkbar` 画，页面不自己画标题元素。
