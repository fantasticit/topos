# Spec: 预览、自动化与技能目录收尾

## Requirements

### Requirement: HTML 适应宽度按固有内容缩放

系统 SHALL 测量未被 iframe 横向裁切隐藏的文档宽度，并将完整内容缩放进预览视口；原始尺寸模式 SHALL 保留横向滚动。

### Requirement: 新建任务工作台居中

系统 SHALL 将标题、说明和输入区作为同一组在可用主区域垂直居中，同时保持同一阅读轴。

### Requirement: 自动化模板足量且分类轻量

系统 SHALL 提供热门推荐、金融投资、生活服务、学习办公四类模板；默认分类 SHALL 至少显示五份起稿。分类控件 SHALL 为无通栏底色的横向标签，并通过可访问状态表达当前选择。

### Requirement: 删除技能不清空无关条目

删除成功后系统 SHALL 只移除被删除技能；一次目录重读失败 MUST NOT 清空其他技能。

![S-POLISH-01 居中新建任务与轻量模板导航 v1](../../assets/polish-v1.png)

- 屏幕：S-POLISH-01
- 版本：v1
- 日期：2026-09-13
- 状态：已确认
- 设计源：[SVG 初稿](../../assets/polish-v1.svg)
