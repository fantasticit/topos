# 腾讯会议连接器组件

基于 [TencentCloud/tencentmeeting-cli v1.0.16](https://github.com/TencentCloud/tencentmeeting-cli/tree/v1.0.16)，MIT 许可。这里是**象外的补丁构建**，不是腾讯官方发布的原版二进制。

唯一业务补丁：`internal/proxy/rest-proxy/proxy.go` 的 `RequestProxy` 在 HTTP 方法不是 GET 时将 `opts.MaxAttempts` 设为 0，防止响应丢失后重复创建会议。认证、参数、API 与加密存储实现沿用上游。编译版本标为 `1.0.16-topos.1`。

复现：准备 Go（本次版本见 build.json），检出上游固定提交 `069867f7af86fef4f80cd9e9662bfef3886c92eb`，在 Topos 根目录运行：

```sh
node tools/build-tencent-meeting.mjs /path/to/tencentmeeting-cli
```

脚本只导出该提交，应用补丁并运行真实 HTTP 超时回归，构建五个平台后生成归档和哈希清单。加 `--red` 则在未打补丁的源码上运行同一用例，预期因重复写入而失败。编译器可通过 `TOPOS_GO_BINARY` 指定。

运行时只提取匹配平台的二进制，并校验归档、二进制及版本。Windows arm64 暂无制品，不以 x64 静默替代。macOS 二进制在受管安装时可被系统询问密钥链权限；真实账号及 Windows 上机验证独立于交叉编译验证。

`build.json` 记录精确源码、Go 版本和制品校验值；`LICENSE` 为上游许可；`licenses/` 保存编译器及模块依赖许可。制品不需要客户安装 Go 或 npm。
