# 任务

## 一、UX 稿（补录，单独一个提交）

- [x] 一张标注修改前后的局部图（`assets/ux-01-follow-on-send.png` ＋ 可重出的 HTML 源）
- [x] `design.md` 内嵌并写明「补录、实现先于图」与代码基线
- [x] `specs/transcript-scroll/spec.md` 补上队列那一档与「跳完还跟不跟」两条场景

**这一节与实现分成两个提交，但请注意：图确实是在实现之后画的**（第一版里我以「这类
改动图上表达不出来」自裁豁免，被独立评审驳回）。git 历史证明的是「稿在实现提交之前」，
不是「稿在写代码之前」——不冒充事前设计。

## 二、实现

- [x] `ScrollToLatest` 增加 `jumpKey`：变即无条件回到底部；`stickKey` 那一档不动
- [x] `lastUserSignal`：转录里最后一条用户消息 ＋ 队列尾项，两个键空间各带前缀
- [x] Wire：`ConversationWorkspace` 算出这一位交给 `ScrollToLatest`，
      `AppWorkspace` 把 `queue?.items` 递下去
- [x] `scroll-pin.ts` 登记 `watchPinned` 那份影子状态（design D4）

## 三、验证

变异检验（每一条都实测过）：

| 改坏的地方                              | 红了几条 |
| --------------------------------------- | -------- |
| 去掉「回到底部」那一下                  | 1        |
| 把信号从 `jumpKey` 换成 `stickKey`      | 1        |
| 用户消息改成从前往后找                  | 1        |
| **拆掉 `ConversationWorkspace` 的接线** | 1        |
| **信号不看队列**                        | 1        |
| **跳完不认「贴底」**                    | 2        |

后三条是独立评审指出的「杀不死」，补用例之后都杀得死了：

- 接线：`test/integration/transcript-follow-wire.test.tsx` 用探针替掉 `ScrollToLatest`，
  断言它收到的 `jumpKey` 随最后一条用户行变化——滚动 jsdom 测不了，**接线测得了**，
  这两件事此前被混成了一件。
- 「跳完还跟不跟」：夹具的 `scrollHeight` 从常量改成 getter，才测得到"跳到底之后内容
  继续长"这一档；顺带守住了「滚动到最新」那颗按钮跟着收起（spec 的验收 AND）。

- [ ] 人工验收：翻到历史中段、在模型正在跑的时候发一句，看是否落到底部（真实滚动
      jsdom 验不了，这一条只能靠人跑一遍）

## 已知口子

- **真实滚动没有端到端用例。** jsdom 没有布局，`scrollHeight` 恒为 0，只能用手写尺寸在
  组件级模拟。仓库有 `vitest.browser.config.ts`（Playwright）那条路，本次没走。
- **队列到界面那一段没有集成用例**：模型层守着「队列变了信号就变」，接线用例守着
  转录那一半；「入队后真的滚了」要靠人验。
- 打开一条已有历史的任务时也会落到底部（`jumpKey` 从无到有），历史回放期间还会变
  N 次。终点是对的，见 design D1。
- `watchPinned` 的影子状态未修，见 design D4。
