# 任务：团队成员与外部 Agent 的调度合流

## UX 初稿与 spec

- [x] **UX 初稿已就绪**：`assets/ux-team-transcript-v1.html` / `.png`
      （屏幕编号 T-1 ～ T-6，v1，2026-09-10，状态 **初稿（待确认）**）。
      基线是 `topos-external-agent/assets/ux-transcript-ia-v2`（已确认），三档密度、
      不折叠、Motion 参数与状态词一字不改。
- [x] **裁决已写进 spec**：`design.md` 的「UX：同一段转录里有多个执行者时，身份怎么表达」
      一节（D8 身份写在段头 / D9 状态判据只有一处）。
- [x] **一次改稿已记录**：v1 头一版给每位成员配了一条通体色带，被
      `tokens.css`「语义色调只给图标、标记与细边用」与 v2「轮次去掉边框、彩带与内边距」
      两条既有裁决同时否掉；改为段头四格 + 既有执行者卡边界。**旧方案没有留在文档里。**
- [ ] **未决**：用户尚未确认这一版。**「初稿已生成」不等于「用户已确认」。**

## 实现与对照验收

- [x] 实时那一路：成员任务的展示帧不再被 `states(host)` 那道闸丢掉
      （`topos-host/src/external-conversation.ts`）。
- [x] 成员名随任务存下并一路带到界面
      （`plugin-external-agent/src/task-types.ts` · `task-manager.ts` →
      `topos-host/src/member-external-delegate.ts` · `external-agent-runtime.ts` →
      `topos-app` 的 `ExternalExecutionLookup`）。
- [x] 段头四格 + `data-turn-owner` / `data-member-turn` / `data-turn-state`
      （`topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx` 的 `TurnHead`）。
- [x] 主 Agent 与外部 Agent 共用同一枚状态胶囊，缺省档不摆。
- [ ] **对照验收未做**：初稿与实现的逐项比对要等用户确认这一版之后再做。

## 已知口子

- **缩进层级没进实现**：它比卡边界更能画出"是团长派出了这一位"，但需要改
  `app-transcript.module.css`，那份文件本轮由用户自己在改，未碰。
- **历史回放里成员段仍会沉到转录末尾**：`transcript-rows.ts` 的 `insertRow` 按运行标识
  回插，而团长整条历史共用一个回放运行标识。本轮只修了实时那一路。
- `.status[data-assistant-status=...]` 三条相位着色规则在 `app-transcript.module.css`
  里成了死代码，同因该文件在避让清单上而未清理。
