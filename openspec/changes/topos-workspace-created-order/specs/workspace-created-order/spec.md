# 工作区创建时间排序规格

## ADDED Requirements

### Requirement: 工作区列表按创建时间倒序

系统 MUST 使用工作区清单中的创建时间，为可见工作区列表按从新到旧排序；同一创建时间 MUST 有稳定的次序。工作区内任务的顺序 MUST NOT 因工作区排序改变。

#### Scenario: 新建工作区排在前面

- **GIVEN** 已存在多个工作区，名称顺序与创建顺序不同
- **WHEN** 用户新建工作区或重新打开应用
- **THEN** 新创建的工作区显示在旧工作区之前

#### Scenario: 重命名或恢复显示

- **WHEN** 用户重命名工作区，或将隐藏的工作区重新添加到列表
- **THEN** 列表仍按原工作区创建时间排序

#### Scenario: 相同创建时间

- **GIVEN** 两个工作区清单记录相同的创建时间
- **WHEN** 系统列举工作区
- **THEN** 两者的相对次序每次一致

设计图：[D1 亮色](../../assets/workspace-created-order-light.png)、[D1 暗色](../../assets/workspace-created-order-dark.png)；版本 v1，2026-09-22，状态为未获用户确认的初稿；[可编辑源](../../assets/workspace-created-order.html)。
