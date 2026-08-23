## Purpose

失败预算按**性质**收费，而不是按次数。探索中改得对的失败、环境抖动、以及"工具成功地报告了一个问题"，都不该与真故障同档。

## MODIFIED Requirements

### Requirement: 命令失败按退出码分流

`command-failed` MUST NOT 一律记成 `ran-and-failed`。shell 退出码里语义明确的那几个 MUST 按其性质分流：

| 退出码   | 含义             | 归档             | 理由                                             |
| -------- | ---------------- | ---------------- | ------------------------------------------------ |
| `127`    | 命令不存在       | `invalid-call`   | 模型读了结果就会去查正确的名字——这正是该档的定义 |
| `126`    | 找到了但不可执行 | `invalid-call`   | 同上                                             |
| 其余非零 | 命令跑了且失败   | `ran-and-failed` | 维持现状                                         |

退出码惯例在非 POSIX 壳上不保证成立；判不出来时 MUST 退回 `ran-and-failed`（现状），MUST NOT 因为判不出来就不计费。

#### Scenario: 脚本名写错

- **GIVEN** 模型调了一个不存在的脚本，壳返回 `127`
- **THEN** 该次失败不计入失败预算，AND 结果照常回给模型

#### Scenario: 命令真的跑失败了

- **GIVEN** 命令执行了并以 `1` 退出
- **THEN** 该次失败计入失败预算

### Requirement: 超时自成一档

`timeout` MUST NOT 与 `command-failed` 同档。超时的性质是"再试一次可能就好"（装依赖、拉大文件），而不是"这条路走不通"。

它 SHALL 仍然计费——否则一条必然超时的命令可以无限重试——但 MUST 比 `ran-and-failed` 宽。

#### Scenario: 装依赖第一次超时

- **GIVEN** 一次 `pip install` 因超时被杀
- **WHEN** 模型重试同一条命令并成功
- **THEN** 整次运行没有因为那一次超时而逼近预算上限

## ADDED Requirements

### Requirement: 非零退出可以被声明为预期内

命令工具 MUST 提供一格入参，让调用方声明**这次调用的非零退出是预期内的**。声明之后，非零退出 MUST NOT 计入任何失败计数，退出码与两路输出 MUST 如实回给模型。

这一格存在的理由是可举证的：linter、测试运行器、`grep`（无匹配返回 `1`）都以非零退出作为**正常的输出通道**。实测里一次"质量检查发现 footer 溢出"被记成 agent 的失败——那次调用里工具**成功地完成了它的工作**。

工具描述 MUST 点名这几类典型场景：这一格靠模型记得用，不点名等于没有。

#### Scenario: 质检脚本报告发现了问题

- **GIVEN** 调用声明了非零退出是预期内的
- **WHEN** 质检脚本以非零退出报告发现了问题
- **THEN** 不计入失败预算，AND 退出码与输出如实回给模型

#### Scenario: 没有声明

- **GIVEN** 调用没有声明
- **WHEN** 命令以非零退出收场
- **THEN** 按退出码分流（见上）

## Non-goals

- 不改 `DEFAULT_MAX_TOOL_FAILURES` 与 `DEFAULT_MAX_TURNS` 这两个**库默认值**。它们保守是对的：替所有嵌入方决定"愿意烧多少"是错的。该调的是宿主的装配（见 `topos-tools` 那一份）。
- 不动 `never-ran` 的立即终止，也不动 `invalid-call` 不计费——那两档的判据经过论证且没有出问题。
- 不重造分类机制。工作项的拒绝（`layer-busy` / `illegal-transition`）**已经**落在 `invalid-call`，不要重复"修"它。
