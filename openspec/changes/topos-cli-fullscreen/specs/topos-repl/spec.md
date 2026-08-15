## ADDED Requirements

### Requirement: 交互呈现使用主缓冲

交互式持续会话在 TTY 上 SHALL 在终端主缓冲上呈现，MUST NOT 默认进入备用屏幕缓冲。用户 MUST 能用终端自身的滚动回翻已输出的对话内容。

#### Scenario: 回翻靠终端

- **WHEN** 用户在交互式 TTY 中进行多轮对话且输出超出一屏
- **THEN** 用户可通过终端滚动回看先前输出，而无需应用内视口控件

#### Scenario: 非交互路径不受影响

- **WHEN** 在非 TTY 或非交互环境中执行
- **THEN** 命令仍可完成

### Requirement: Node 运行时下限

`@topos/cli` 的对外 Node 下限 MUST 与其绑定的终端渲染库所声明的 `engines.node` 一致，且 MUST NOT 低于 `22`。

#### Scenario: 声明与渲染库对齐

- **WHEN** 检查包清单与已安装渲染库的 `engines`
- **THEN** 本包 `engines.node` 与渲染库声明一致
