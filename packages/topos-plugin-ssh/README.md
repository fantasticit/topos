# @topos/plugin-ssh — SSH 配置

在桌面端设置中提供 SSH 主机的本机配置管理：保存主机名称、地址、端口、用户名与可选的 OpenSSH 公钥，并校验公钥格式、计算 SHA-256 指纹。本插件只管理本机配置与公钥检查，不读取私钥、不探测也不连接远程主机。

## 能力

- **控制方法（control）**，共 5 个（`src/control.ts`，按用户作用域存储）：
  - `ssh-config.list` — 列出当前用户未删除的主机配置
  - `ssh-config.save` — 新建或更新主机配置（参数 `id`、`expectedRevision`、`label`、`hostname`、`username`、`port`，可选 `publicKey`）
  - `ssh-config.remove` — 删除主机配置（参数 `id`、`expectedRevision`）
  - `public-key.inspect` — 校验公钥并返回 `algorithm`、`fingerprint`（`SHA256:` 前缀）与规范化的 `publicKey`
  - `ssh.availability` — 返回固定的可用性描述：`state: "unconnected"`、`localConfiguration: true`、`remoteExecution: false`、`keyGeneration: false`、`reason: "remote-service-unconnected"`
- **界面（surface）**：`ssh-configuration`「SSH 本机配置」，slot `settings`，`layout: panel`，`settingsPlacement: pane`，归入 `data-security` 分组（`settingsOrder: 40`）。提供主机列表、添加 / 编辑对话框与删除操作。
- **存储**：用户级，数据目录 `ssh-configuration`。

## 启用与依赖

- 能力键 `ssh-capability`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: true`。
- 发行：仅出现在 `desktop` profile，`removable: true`，不申请本机原生能力（`nativeCapabilities` 为空）。不在 `cli` profile 中。
- 不声明 `requires`、`dependencies` 与 `modelSlots`。

## 限制与注意事项

- 主机地址须以字母、数字或 `[` 开头，不得含空白、`/`、`@`、`\`，长度不超过 253；用户名须匹配 `^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$`；端口为 1–65535 的整数。
- 公钥只接受 `ssh-ed25519`、`ssh-rsa`、`ecdsa-sha2-nistp256` 三种算法的 OpenSSH 公钥文本，大小不超过 16384 字节；会校验 base64 编码与报文内嵌的算法名，`ssh-ed25519` 还会校验密钥长度。
- 保存与删除都按 `expectedRevision` 做修订号比对。删除是逻辑删除：记录被标记 `deleted: true` 后不再出现在列表中。
- 远程执行与密钥生成不可用（见 `ssh.availability` 的返回值）。

## 开发

- 构建：`pnpm -F @topos/plugin-ssh build`（含 `vite.surface.config.ts` 的界面构建）
- 测试：`pnpm -F @topos/plugin-ssh test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`（`specs/q2-workbench/`、`slices/q2-workbench.md`）
