## Purpose

写长内容有一条工具面内的正路；命令工具与产物工具的说明覆盖模型踩得到的那几个坑；宿主的预算装配与它自己的轮数预算取同一量级。

## ADDED Requirements

### Requirement: 写文件支持追加

写文件工具 MUST 提供追加模式。

理由是可举证的：入参里的内容是**模型输出的一部分**，一次写完一个长文件 = 一次超长的模型输出，撞上输出上限就是入参 JSON 被截断、整次调用作废。实测里模型因此退回 PowerShell 分块写——**而 shell 写文件的编码坑（BOM、`-Encoding ASCII` 把非 ASCII 变问号）正是命令工具描述里白纸黑字警告过的**。把模型逼上一条自己警告过的路，是这条缺陷真正的代价。

追加 MUST NOT 改变任何权限判定：只读运行里照旧拒绝，可写根一个字不动。

#### Scenario: 分两次写完一个长文件

- **GIVEN** 一份内容一次写不完
- **WHEN** 先写一次、再以追加模式写第二段
- **THEN** 文件内容是两段拼起来的，AND 没有经过 shell

#### Scenario: 只读运行里追加

- **GIVEN** 本次运行是只读的
- **WHEN** 以追加模式写
- **THEN** 照旧被拒，理由与整写一致

## MODIFIED Requirements

### Requirement: 默认超时与超时上限是两个数

命令工具的「不给 `timeoutMs` 时用多少」与「`timeoutMs` 最多能给到多少」MUST 是两个可分别配置的值。

现状把它们合成了一个：`ceiling = options.timeoutMs ?? DEFAULT_TIMEOUT_MS`，随后 `Math.min(asked, ceiling)`，入参说明写着「只能比工具配置更短」。而两个宿主**都没有配** `config.timeoutMs`，于是 `DEFAULT_TIMEOUT_MS = 120_000` 既是默认值又是硬上限。

后果是一条彻底没有旁路的边界：模型明知 `pip install PyMuPDF`（Windows 上常要现编）要跑十分钟，也只能要到两分钟——它可以往下调，不能往上调。实测里那次装依赖被 SIGKILL，重试仍是两分钟，必然再撞。

放宽 MUST 仍由部署方封顶：`timeoutMs` 可以在默认值之上、上限之内取值，超过上限 MUST 钳到上限，MUST NOT 让模型越过宿主的配置。

#### Scenario: 模型给一条已知的长命令更长的超时

- **GIVEN** 上限高于默认值
- **WHEN** 调用给出的 `timeoutMs` 大于默认值但不超过上限
- **THEN** 按给出的值执行，AND 不被钳到默认值

#### Scenario: 要得比上限还多

- **WHEN** 调用给出的 `timeoutMs` 超过上限
- **THEN** 钳到上限

### Requirement: PowerShell 工具说明覆盖 5.1 的语法差异

PowerShell 的工具描述 MUST 说明 Windows PowerShell 5.1 不支持 `&&` 与 `||`（管道链操作符是 PowerShell 7 才引入的）。

那份描述已经细到写了 5.1 的 BOM 编码坑——作者显然知道版本差异，只是没覆盖到语法这条。实测里模型第一条命令就用了 `||`，直接语法报错。

#### Scenario: 模型要串接两条命令

- **WHEN** 模型读到 PowerShell 工具的描述
- **THEN** 描述里说得出 5.1 上不能用 `&&` / `||`

### Requirement: 产物工具说明扩展名不会被补

草稿与产物的 `name` 说明 MUST 明说：**系统按给定的名字原样落盘，不补扩展名**。

原样落盘是对的（不猜调用方意图），缺的只是那句话。实测里模型写入 `book_summary`、随后按 `book_summary.md` 去读，找不到。

#### Scenario: 名字没带扩展名

- **WHEN** 模型读到 `name` 那一格的说明
- **THEN** 说明里说得出扩展名要自己写

### Requirement: 宿主的失败预算与轮数预算同量级

桌面宿主与命令行宿主 MUST 显式装配失败预算，且量级与各自的轮数预算相称。

`DEFAULT_MAX_TOOL_FAILURES` 与 `DEFAULT_MAX_TURNS` 都是**库的**保守默认，保守是对的。但两个宿主此前**只调了轮数没调失败预算**——轮数从 20 调到 3000，理由写着「二十步跑不完一件真活」，而同一条理由对失败预算成立得一模一样。

#### Scenario: 一次要装依赖、试脚本、跑质检的任务

- **GIVEN** 桌面宿主装配的一次运行
- **THEN** 失败预算不是库默认的那个数，AND 与该宿主的轮数预算相称

## Non-goals

- **不调大 `DEFAULT_TIMEOUT_MS` 本身**。两分钟作为**默认值**是对的——绝大多数命令跑不了那么久，默认值高意味着一条卡死的命令要拖两分钟以上才被发现。要改的是「默认值不该兼任硬上限」。
- 不给命令工具做超时的自动推断。「这条命令要跑多久」没有可靠判据，猜错的两个方向都更糟。
