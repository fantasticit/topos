# C9 内容透明真机验收

2026-11-18，隔离的 macOS「Topos 主题验收」窗口。事前初稿先于实现提交：`8338b0a58`；内容透明实现 `5acbbc146`；独立文档修正 `e942b39c8`。后者构建并铺入应用资源后重新启动验收，未发送消息或修改业务数据。

## 根因与修正

文件表、技能卡片、智能体目录及卡片各自绘制背景，遮挡宿主壁纸。GitHub 还有第二层：独立 iframe 的 html/body 消费主题文档底色；只清除 repository-pane 仍会露出深绿色矩形。本轮让这些内容层透明，由宿主绘制背景。保留边框、头像、选中、悬停、输入、菜单、弹窗和专业预览的原有语义与承托。

## 实际结果

- 橡皮管无图片深色与亮色：四个入口不再叠加独立橄榄色块；GitHub 文档与工作区连续。
- 诊断图片主题深色：文件表头、表体、空态以及技能卡片、智能体目录和 GitHub 的空白区域均能透出几何壁纸。
- 窄窗 756px：GitHub 页头与页签可操作，无新增横向背景块。Issues/PR 点击切换成立；不将未验证的方向键切换记为通过。
- 智能体详情弹窗保持实底，正文不与下层重叠；Escape 关闭成立。未执行添加、删除、安装或外部服务操作。
- 结束恢复橡皮管动画、深色、原窗口大小，停留 GitHub 供用户直接核对；现有会话未修改。

## 真机截图

![GitHub 深色，绿色矩形已移除](assets/github-dark-e942b39c8.png)
![GitHub 亮色](assets/github-light-e942b39c8.png)
![GitHub 图片主题](assets/github-wallpaper-dark-e942b39c8.png)
![文件列表图片主题](assets/files-wallpaper-dark-e942b39c8.png)
![技能图片主题](assets/skills-wallpaper-dark-e942b39c8.png)
![智能体图片主题](assets/agents-wallpaper-dark-e942b39c8.png)
![GitHub 图片主题窄窗](assets/github-wallpaper-narrow-e942b39c8.png)
![详情弹窗保留底色](assets/agent-detail-wallpaper-dark-e942b39c8.png)

图片主题使用自行绘制的几何诊断图，并非用户壁纸。验证内容层透明，不承诺任意图片与任意明暗组合都满足文字对比标准；深壁纸强制亮色的次要文字对比未作为通过项。Windows、真实 GitHub 联网仓库及外部模型未实测。

## 独立界面复核

`impeccable_finish_reviewer` 只读核对两次实现及上述八张原生截图，判定 `disposition: ship`，无范围内 P0/P1/P2；只确认画面与样式范围，不额外声称独立运行行为测试。

## 命令验证

四个受影响插件、共享 UI 和桌面前端构建退出 0；GitHub 文档修正后再次构建并铺包重启。当前最终提交的受影响测试、Sumi runtime 与 PR 报告另以门禁回执为准，不以历史任务勾选替代。
