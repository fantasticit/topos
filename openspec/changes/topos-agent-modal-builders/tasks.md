# 任务

- [x] 撤掉「本工作区」那一节与两节的组头（D1 / D2）
- [x] 自建 Agent 进卡片网格，编辑与删除收进详情弹窗
- [x] 「添加 Agent」与「组建 Agent 小队」改为弹窗内嵌（D3）
- [x] 弹窗正文可滚动，标题与动作条不动（D4），并在真浏览器里验
      （`@topos/app` 的 `test/integration/agent-builder-modal.browser.test.ts`）
- [x] 立机检：Agent 那一档不出现运行时那一类档案
      （`@topos/plugin-team` 的 `test/surface/runtime-shadow.test.ts` 判纯函数，
      `@topos/app` 的 `test/integration/agent-catalog-manage.test.tsx` 从最外层钉住）
- [x] 页标题归工作栏一处出（D6）

## 已知口子

- **自建的本机命令行 Agent 在那片网格里不再退到品牌标志。** 卡片走的是宿主那一侧的
  `AgentAvatar` + 首字兜底（`summon-face.ts`），而品牌那一档住在插件那一侧的 `AgentFace`
  里——宿主那份清单上没有运行方式这一栏，卡片因此判不出来。设过头像的那些不受影响。
  要补的话得给 `SummonListing` 加一栏，而那是 `@topos/host` 的事。
- **宿主一格目录都不给时，Agent 那一档的正文是空的。** 从前那里还有「本工作区」那张表兜着。
  命令行宿主没有这一屏，桌面宿主装得上 `summon.list`，因此今天没有真实入口走到这一支；
  真要摆一句空态的话，文案与判据都该由那一档自己出，不该由插件猜宿主为什么没给。
