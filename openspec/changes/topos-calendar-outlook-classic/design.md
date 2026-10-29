# 经典版 Outlook 本地日历同步

## 范围与裁决

用户要求移除 QQ 邮箱连接，并将 Outlook 改为本机经典版读取。取代 topos-calendar-planner C04/C05 的授权和连接流程。沿用既有弹窗、Ant Design 组件和主题，Operate 模式；移除页签、客户端 ID、租户与授权码字段。

同步器通过宿主已提供的 ProcessRunner 执行固定 PowerShell 脚本，使用经典版 Outlook 对象模型，只读默认日历。排序、展开重复日程后按日期窗口过滤，输出完整快照，失败或截断不得导入。最多 10000 条，超限明确失败。COM 引用释放但不退出用户的 Outlook。不建立新的平台接缝。

本地连接使用独立状态文档 outlook-local-sync.json；旧云端状态不代表本地授权。历史 QQ/云端会议保留，来源字段仍能读取；删除旧授权、IMAP 和邀请解析的执行路径及依赖。既有凭据由原凭据服务持有，本次不跨插件直接修改其存储。首次连接显式触发；默认日历身份改变时要求断开重连。

## C06 · v1 · 2026-10-29 · 初稿

![亮色设计](assets/local-sync-light.png)
![暗色设计](assets/local-sync-dark.png)

设计源：[HTML](assets/local-sync.html)。图片在界面实现前归档，非用户确认稿。

C06-A：原工具栏同步入口打开弹窗；“连接并同步”读取并导入后保存连接。说明 Windows 经典版、默认日历、只读范围与启动 Outlook 的可能性。关闭弹窗不停止后台同步。
C06-B：显示最近同步时间、立即同步、断开；断开经现有确认弹窗，终止在途读取，保留事项。
C06-C：读取失败显示可操作说明并允许重试；非 Windows 显示支持条件。加载和同步中禁用重复操作；失败保留原快照与同步时间。

## 验收

亮暗使用同一主题，窄窗口自然换行，长错误文字不溢出；键盘使用原 AppModal 焦点与按钮语义。无新增动画，减少动态效果继承组件库。测试从控制入口验证连接、周期同步、取消、重复实例与完整快照导入。真实机器当前没有经典版，验证实际缺失路径；成功 COM 读取需要经典版环境补充验收。

## 实现补充

重复异常实例的身份取原始实例时间，避免改期产生重复记录。通过 `PidLidExceptionReplaceTime`（PSETID_Appointment / 0x8228 / PT_SYSTIME）读取原始 UTC 时间，依据[微软属性定义](https://learn.microsoft.com/en-us/office/client-developer/outlook/mapi/pidlidexceptionreplacetime-canonical-property)。读取失败拒绝整次快照。

实现验收使用本机浏览器承载生产组件和真实控制入口，覆盖缺少经典版时的提示、亮暗主题和窄窗；不替代安装包真机验收。

![亮色实现](assets/implementation-light.png)
![暗色实现](assets/implementation-dark.png)
![窄窗错误提示](assets/implementation-narrow.png)
