# 按钮 Orb 视觉与状态修正

2026-11-20，v1 设计初稿；用户反馈两种会话均出现少量粗点和阶段不变。本 change 修复已合并 PR #422 的问题。

![F1–F2 设计初稿](assets/draft-v1.png)

## 依据与范围

- 官方 https://libraries.dev/orbs 使用 64px 预设，示例也通过 CSS 显示为 56px；20px 是单独调校的行内版本。已安装 0.3.2 引擎同一 working 采样中，20px 为 39 点、64px 为 516 点。两者并非等比几何，前次选型降低了粒子密度。
- 使用官方 64px 预设并等比显示为 32px，保留现有 36px 按钮和对比度；不自定义粒子数量、速度或算法。三帧几何由官方引擎生成，源见 assets/draft-source.mjs 与 draft.py。
- 现有判据优先任意未冻结工具，导致较新的 message.delta 不能改变 working；同时排除所有 speaker，使同一运行的通用 speech 也被排除。使用真实 applyFrame 投影复现，不以手工 UI 属性替代事件链路。
- F1：在本会话、本次运行内按最大 seq 选择最近的有效工具/思考/正文活动；较新的思考或正文可取代较早工具。最新活动已封存而运行尚未结束时回退 working。
- F2：署名是呈现元数据，不能当成排除本轮活动的理由；仍按 runId 隔离历史和其他运行。不识别具体插件或工具名称。

## 保留的交互与适配

沿用此前确认的 queued→breathing、thinking→solving、writing→composing、working→working、waiting→静止 breathing。终态恢复箭头，运行中有草稿仍发送/排队；Beam、键盘和停止语义不变。减少动态效果、隐藏和离屏仍暂停。亮暗及窄窗均核查完整球体不裁剪，停留、取消和新运行不残留旧阶段。
