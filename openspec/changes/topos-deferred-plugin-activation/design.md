# 设计

## 机制全是现成的

- 运行中启用插件：`RuntimeActivationControl.setEnabledPluginIds`，「插件」页的开关走的就是它。
- 插件清单在发现阶段就有（实测 10 ms）；`activating` 是既有状态，`holder-gate` 把它当启动中。
- 目录失效：`host.emitCatalog` → `catalogRevision` → `useCatalogInvalidation` 重读命令、目录与资产。

新增的只有 `deferActivation` 选项与一道闸（`topos-host/src/plugin-activation-gate.ts`）。

## 闸是白名单

激活期间只放行第一屏要读、且答案不依赖插件代码的方法，其余等激活结束。

判错不对称：漏列只是多等一会儿；默认放行则 `session.submit` 会拿到缺工具的运行，且不报错。

`plugin.list`、`plugin.commands`、`expert.list` 在放行之列：它们先给已知部分，失效后重读。

## 状态不能报停用

发现后、激活前的插件报 `activating`，不报 `disabled`：它们没有被停用。`#pending` 挡住
`#reconcileVerdicts` 把它们改写成 `disabled`，第一次 `#switch` 结束时清空。

## 失败与收场

- 单个插件失败记在它自己的状态上；整轮失败只留一行日志，闸照开，否则一个插件拖住全部请求。
- 收场期间 `revoke` 排在在途切换之后（`#switching`），不并发。

## 只开在真实进程入口

`deferPluginActivation` 由 `startFromArgv` 传入。`startDaemon` 的嵌入方拿到句柄时要的是装配完的宿主。
