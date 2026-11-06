# 日历提醒遵循客户端通知设置

模式：Operate。局部状态修复，沿用现有提醒卡、按钮、主题与布局。

## 根因与裁决

日历 standalone 入口直接调用浏览器 Notification，绕过宿主桌面通道和 clientNotifications。投递返回 false 后组件将 permissionMissing 永久置为 true，成功时也不清除。

新增平台中性的 notification.deliver / notification.requestPermission 界面能力，通知属于客户端自身概念，会话通知也是既有消费者。平台统一读取实时客户端通知设置，插件不读取宿主配置或 Tauri。投递返回 delivered / disabled / unavailable；只有 delivered 写已通知回执。关闭设置不请求权限，不投递、不报错，重新开启后下次轮询补发。真实不可用仍保留原提示。授权操作使用与通用设置相同的宿主权限能力。

## UX 初稿

S1–S3，v1，2026-11-05，状态：初稿（未声称用户确认）。设计源：assets/draw.ps1。

![通知状态初稿](assets/ux-v1.png)

入口为现有全局提醒，目标动作是查看事项或标记已读；关闭提醒只收起卡片。没有新增导航或破坏性操作。无待处理事项时不显示卡片；数据加载与失败继续沿用原状态。开关关闭不显示额外标记。失败后关闭开关或投递成功须清除旧提示。权限请求不能改变客户端通知开关。

验收：S1 无投递及回执且可查看/已读；S2 单次投递、回执失败只重试回执；S3 保留提醒、失败提示可重试。亮暗主题、窄窗口已完成原生窗口验收，见 [验收记录](tasks.md)。长标题与完整键盘导航未单独进行原生验收。无新增动效。

## Windows 免安装通知身份

真机对照发现：现有客户端通知与后台通知都经过 Tauri notification 插件；系统接收到通知不代表横幅已显示。关闭请勿打扰后，PowerShell 的已注册身份可显示横幅，小搭身份仍不显示。仅增加 DisplayName 注册表值无效；创建带 `dev.topos.desktop` AppUserModelID 的开始菜单快捷方式、等待系统识别后，同一通知出现横幅。移除实验注册表值后仍可显示。

因此保留现有通知后端，在 Windows 桌面初始化时准备当前用户的开始菜单快捷方式，AppUserModelID 与产品配置 identifier 一致。使用系统 COM 接口写入，避免调用外部脚本。不另写注册表。重复启动不重写匹配的快捷方式；移动免安装目录后更新本产品入口；不覆盖其他应用的同名入口。初始化失败记入启动日志，不阻断客户端启动。

这是免安装版补齐系统通知身份的行为，开始菜单入口沿用产品名与图标，不改变客户端界面。使用说明须告知入口的创建与删除方法。原生测试在临时目录读取实际 `.lnk` 的属性和目标；正式验收须移除实验入口，从成品首次运行检验真实横幅。

参考：[Microsoft：通过 AppUserModelID 启用桌面通知](https://learn.microsoft.com/en-us/windows/win32/shell/enable-desktop-toast-with-appusermodelid)。
