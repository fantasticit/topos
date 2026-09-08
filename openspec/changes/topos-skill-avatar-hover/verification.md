# 验证记录

设计提交先于实现提交。新增三入口回归先红：只找到 1 个图片头像，预期 3 个；接通数据传递与共享组件后通过。移除 assetsOf 的头像传递，回归再次失败，逐字节恢复源码后通过。

- 目标行为回归：4 文件、29 条通过。
- 浏览器回归：1 条通过，悬停前后内容位置不变，三个入口使用同一图片资源。
- app 类型与 lint、ui lint 通过；依赖包构建通过。
- Impeccable 检测结果为空列表。
- 1200px 亮暗、430px 亮色截图验收：同源图片及缺图首字一致，无页面横向溢出。截图使用实际组件及随包 Word 技能图标，数据为示例；不等同安装包验收。

![实际亮色](assets/implemented-light-1200.png)
![实际暗色](assets/implemented-dark-1200.png)
![实际窄窗口](assets/implemented-light-430.png)

日志位于本机 `/tmp/topos-skill-hover-{red,mutation,green-final,browser-final,type-final,lint-final,ui-lint}.log`。独立审查与完整推送门禁结果随后补充。

## 最终交付

完整推送门禁通过：app 2662 条、浏览器 17 条、CLI 1157 条、host 1460 条、桌面 117 条、Rust 85 条（2 条既有跳过），相关插件、工具与审计通过。日志 `/tmp/topos-skill-hover-push-final.log`，退出码 0。首次全量检出跨模块私有导入 1 条失败，经公开接口导出修复后全量通过。PR #95 已创建，未合并、未打新安装包。
