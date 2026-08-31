# 生成式界面插件

参考 [dsh-genui](https://github.com/omdsh-dev/dsh-genui/blob/main/README.zh-CN.md)，为 Topos 增加由模型描述、用户操作的结构化界面。采用原生插件协议，不引入 DSH 宿主、不监听 App DOM。

本变更基于尚未合并的插件纵向独立化分支，独立提交 PR。功能归属 `@topos/plugin-genui`；官方目录仅负责发行聚合。

首期交付回答内界面、工具渲染、会话侧栏、本地表单与测验、基础图表和显式动作提交。3D、完整 ECharts、成就系统不在默认范围内；它们不是完成核心闭环的前提。

真实宿主接线验证暴露了旧提交端口丢失工作区身份的问题，因此本次同时补充通用 `agentHost.submitToSession` 与队列归属校验。宿主改动限于通用作用域契约，不新增 GenUI 业务判断；原插件独立闭环目标不等于禁止修复真实的通用协议缺口。
