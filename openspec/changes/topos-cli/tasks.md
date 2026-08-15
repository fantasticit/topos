## 1. 包骨架

- [x] 1.1 创建 `packages/topos-cli`（package.json、bin 入口 `topos`、tsconfig、vitest、eslint）
- [x] 1.2 依赖审计：只允许终端渲染库，禁止应用框架与 agent 编排框架
- [x] 1.3 工作区内引用 `@topos/core`

## 2. 传输

- [x] 2.1 Red：同进程传输必须经过与远程完全相同的编解码路径（构造一个绕过编解码的实现，断言测试失败）
- [x] 2.2 Green：实现 `transport/inproc.ts`
- [x] 2.3 Red：`--transport stdio` 跨进程往返，帧结构与同进程一致
- [x] 2.4 Green：实现 `transport/stdio.ts`（行式 JSON）
- [x] 2.5 该跨进程集成测试进 CI

## 3. 渲染

- [x] 3.1 Red：两个工具并发产生交错事件时，输出按调用标识分组而非按到达顺序拼接
- [x] 3.2 Green：实现 `render/stream.ts` 与 `render/tools.ts`
- [x] 3.3 文本与思考增量分通道呈现，思考默认折叠
- [x] 3.4 Red：断线续传后不重复渲染已呈现的内容

## 4. 应答通道

- [x] 4.1 Red：交互模式下审批的三种结局（允许 / 拒绝 / 取消）各能被正确回传
- [x] 4.2 Green：实现 `render/approval.ts` 与按键处理
- [x] 4.3 Red：**非交互模式下审批结局必须为「不可用」**，且与「拒绝」区分
- [x] 4.4 Red：提问的多选与自由输入能正确回传

## 5. 命令面

- [x] 5.1 `topos run`：交互与非交互两种模式
- [x] 5.2 Red：退出码——正常结束 0、错误 1、参数错误 2、**达到最大轮数 3**、中止 4、沙箱不可用 5
- [x] 5.3 Green：实现退出码映射；断言码 3 不与码 0 混同
- [x] 5.4 `topos replay <sessionId>`：从日志重建并渲染
- [x] 5.5 `topos doctor`：端点连通性、可用沙箱后端与**强制完整性**、技能发现结果
- [x] 5.6 `topos ws list|use|new`

## 6. 现场导出

- [x] 6.1 Red：导出的归档中凭证必须被替换为占位符（构造含凭证的日志用例）
- [x] 6.2 Red：脱敏以**白名单**方式工作——未知字段默认不导出
- [x] 6.3 Green：实现 `report/collect.ts` / `redact.ts` / `archive.ts`
- [x] 6.4 默认不含工作区文件内容；`--include-files` 显式开启并在归档中标注
- [x] 6.5 归档含版本信息与沙箱事实（后端名与强制完整性）

## 7. Wire

- [x] 7.1 用命令行跑通一次真实任务（对 `.env` 配置的端点）
- [x] 7.2 **记录接入过程中暴露的协议问题**，形成协议修订清单
- [x] 7.3 依据清单修订协议，然后冻结 v1（更新 `topos-core-foundation` 的协议 spec）
- [x] 7.4 README：命令面、退出码表、如何导出现场用于反馈问题
