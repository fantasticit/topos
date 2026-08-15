## 1. 接缝定义（Definition）

- [x] 1.1 Red：`confine` 在无可用后端时必须抛出带 `SANDBOX_UNAVAILABLE` 码的错误，不得返回原 argv
- [x] 1.2 Green：实现 `src/exec/sandbox.ts`——模式词汇表、策略类型、`ConfinedArgv`、`SandboxUnavailableError`
- [x] 1.3 Red：`danger-full-access` 策略不得进入 provider（类型层面禁止 + 运行时断言）
- [x] 1.4 Green：以 `ConfinedSandboxMode` 收窄 provider 入参

## 2. 策略解析

- [x] 2.1 Red：工作区根解析——含 `symlink/..` 的 cwd 必须解析到进程真实运行目录（先 realpath 再词法规范化）
- [x] 2.2 Green：实现 `policy.ts`，复用 P1 的 `scope/paths.ts`
- [x] 2.3 Red：优先级——显式批准的模式 > 会话记录的模式 > 部署默认
- [x] 2.4 Green：实现优先级与工作区根回退
- [x] 2.5 Red：同一时刻两个消费者用不同策略调用同一 provider，互不干扰

## 3. 失败归因分类器

- [x] 3.1 Red：**良性提示 + 子进程非零退出**（模拟 ripgrep 无匹配的退出码 1）不得被判为运行器失败
- [x] 3.2 Red：致命行 + 规则约定的退出码 → 判为运行器失败，且优先于拒绝判定
- [x] 3.3 Red：拒绝方言只匹配当前后端，不使用跨后端并集
- [x] 3.4 Green：实现 `classify.ts`，判定顺序为「剔除良性整行 → 匹配致命签名 → 退出码过闸」
- [x] 3.5 Refactor：前台与后台执行共用同一个分类器，返回匹配到的证据行而不改写原始 stderr

## 4. 后端：macOS Seatbelt（最先做，成本最低）

- [x] 4.1 Red：只读策略下写入工作区必须失败，且 stderr 命中本后端的拒绝方言
- [x] 4.2 Green：生成 Seatbelt 策略文件并包装 argv
- [x] 4.3 工作区可写策略：放行工作区与临时区，其余拒绝
- [x] 4.4 报告 `enforcement: 'full'`

## 5. 后端：Linux bwrap / Landlock

- [x] 5.1 Red：非特权用户命名空间被禁用的主机上，`bwrap` 探针必须失败而非误报成功
- [x] 5.2 Green：实现 bwrap 包装（只读绑定根、读写绑定工作区、`--die-with-parent`）
- [x] 5.3 Landlock 后端：较旧 ABI 报告 `partial`，并把启动器的良性提示登记为 informational 整行
- [x] 5.4 Landlock 启动器缺失时该后端不参与探针链，不影响 bwrap 路径
- [x] 5.5 用「打印良性提示后 exec 载荷」的最小替身脚本复现并锁定 3.1 的回归

## 6. 后端：Windows ACL 受限令牌

- [x] 6.1 Green：受限令牌 + 工作区目录授权，包装 argv
- [x] 6.2 报告 `enforcement: 'partial'`，并在文档中写明 Everyone 授权与硬链接的边界
- [x] 6.3 原生扩展缺失时报告 `SANDBOX_UNAVAILABLE`；以不受限模式运行必须由部署方显式配置，不得默认

## 7. 探针与后端选择

- [x] 7.1 Red：多后端链中，探针失败的后端不得被选中
- [x] 7.2 Green：实现功能探针（实际执行最小命令验证限制生效）与按主机缓存
- [x] 7.3 唯一候选跳过探测；其自身拒绝即为 fail-closed 终点
- [x] 7.4 探针结果与所选后端写入遥测（`topos.sandbox.enforcement`、后端名）

## 8. Wire

- [x] 8.1 组装路径集成测试：一条「良性提示 + 非零退出」的完整产品路径被固定，不依赖具体搜索实现
- [x] 8.2 单测一律使用原生边界的确定性替身；真内核用例允许自动跳过但**不得**作为该回归的唯一保障
- [x] 8.3 README：三平台能力矩阵（如实标注 Windows 的部分强制）、fail-closed 契约、stderr 带内归因的局限
- [x] 8.4 确认本 change 未引入网络管控与资源配额（各自独立接缝）
