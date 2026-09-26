# Topos 宠物发布规范

## Requirement: 原生包自描述动作播放

系统 SHALL 接受 schemaVersion 2 的 Topos 宠物包。包 SHALL 同时提供预览图集、九动作清单与九条
动作纹理；每个动作 SHALL 声明纹理帧数、循环与单次播放帧数、10–30 FPS 内容帧率及混合安全边。
动作 MAY 以 `textureColumns` 声明行优先二维布局，以避免高清条带超过 GPU 纹理上限。

### Scenario: 新宠物安装后自动获得流畅播放

- **WHEN** 用户安装通过校验的 schemaVersion 2 宠物包
- **THEN** 插件持久化动作清单和条带
- **AND** 应用无需登记宠物 id 即使用 WebGL 动作管道

### Scenario: 旧包兼容

- **WHEN** 用户安装合法的 schemaVersion 1 宠物包
- **THEN** 应用继续以 8×11 图集播放
- **AND** 不声称为缺失的动作自动创造帧

## Requirement: 发布门禁可重复执行

发布命令 SHALL 校验清单、固定相对路径、FPS 和真实 WebP 尺寸。发布 SHALL 拒绝覆盖已有目录，
并为固定文件集合生成 SHA-256 清单。
schemaVersion 2 安装 MUST 要求该清单存在并验证每个固定文件的 SHA-256；缺失或不匹配时拒绝安装。

### Scenario: 内置宠物统一检查

- **WHEN** 运行 `pnpm pet:check`
- **THEN** 二十只内置宠物的预览图集和 180 条动作纹理全部通过尺寸校验
- **AND** 每只内置宠物声明 schemaVersion 2，动作清单声明 schemaVersion 1

### Scenario: 非法包不能发布

- **WHEN** 动作少于九项、FPS 越界或条带尺寸与声明不符
- **THEN** 发布命令以失败退出且不生成可安装发布目录
