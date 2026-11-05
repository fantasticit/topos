# 技能详情启动对话的关闭时序

版本v1，2026-11-05，初稿；不是用户确认或实现验收。

![S1-S2 初稿](assets/design.png)

设计源：assets/design.html。沿用现有 impeccable Operate 规范，不改布局、品牌、文字层级。

根因：SkillCatalog是保留页面，SkillDetail的Modal portal不跟随路由隐藏；详情onUse仅调用service.use，没有清除selectedName。

S1：详情和卡片菜单使用同一启动处理器；点击启动先清除详情，再发送conversation.create，保留技能引用。无需等待导航请求返回才关闭弹窗。普通取消只关闭详情。

S2：启动拒绝时捕获异常，在技能目录显示已有错误提示，允许重新打开或菜单重试；不留下未处理Promise。复用现有恢复界面，不增加权限或发送模型任务。

验收：保留目录不卸载、创建请求尚未返回时弹窗已关闭；请求成功带正确技能引用；失败可重试；再次打开详情正常。亮暗、窄窗、长正文及Esc沿用现有组件，焦点不被旧portal捕获。
