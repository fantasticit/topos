# 本次离线检查回执

2026-12-01；仅限本 research 交付物，真实 CLI 协议探针未运行。

| 检查                                                                            | 本次结果                                 | 证据范围                                                                                                    |
| ------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Codex schema 生成                                                               | 退出码 0，331 份 JSON                    | 0.171.0、临时 CODEX_HOME；指纹见 versions.json                                                              |
| 全 schema 指纹及 JSON 解析                                                      | 331/331 一致                             | 未更改生成内容，不能证明运行行为                                                                            |
| `pnpm exec eslint openspec/changes/meyli-session-engines/research/probes/*.mjs` | 退出码 0                                 | 所有探针脚本                                                                                                |
| `node openspec/changes/meyli-session-engines/research/probes/verify-probes.mjs` | 退出码 0                                 | Node 语法、账号数值/自由文本/动态键脱敏、匿名关联、首段在进程存活时的握手与退出后文本反例、临时目录清理     |
| `node openspec/changes/meyli-session-engines/research/probes/request-hub.mjs`   | 最终退出码 0，7 条断言                   | 真实 RequestHub 的局部槽行为；首次因缺 core dist 失败已保留录制，探针随后显式定向到真实源码常量，不构建产品 |
| 新增材料隐私扫描                                                                | 未发现本机用户名对应主目录或用户目录实值 | 文档、schema、脚本及所有 JSONL；脚本自身不读取凭证                                                          |
| `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`                   | PASS，tier=delta                         | 首次运行编号 `check#r20261201132057369-5508a0`；定稿后再次检查，最终回执见本次会话                          |

Sumi 首次检查的五条 protected-paths info 是其选定差异范围中的既有项，不代表本轮修改了 control 或其他产品包。前后 `git status --short` 的已跟踪修改仍只有用户预装依赖产生的 external-agent/package.json 与 pnpm-lock.yaml；本轮仅在原先已经未跟踪的 change 下添加 research 材料。没有提交，没有直接写 .git。

doctor 退出码 0，但提示项目 hooks 尚未受信任和其他 worktree 的既有配置问题；本轮通过显式 task/context/check 查询门禁，不声称 hooks 已获用户信任。Task Progress 未记录未知的主会话模型/推理档位，未猜测填值。

全部 `offline-*` 录制都是本机离线诊断，不属于 V01–V10 的真实账号、网络或引擎运行证据。Windows 进程树回收、真实审批及额度、原生桌面 UI、模型任务输出均未验收。

中间复检 `check#r20261201132334646-6f4778` 因运行中输入变化被 Sumi 标为 BLOCKED，退出码 2；不算通过。录制器补充错误码后曾触发复杂度 21/20，已提取判定函数，随后 ESLint 重新退出码 0；自检和请求槽也重新退出码 0。最终 delta 必须在所有文件定稿、停止修改后重跑，其结果以本次会话新回执为准。

## 首批真实录制复核后的修订检查

本轮只分析指挥提供的真实录制，没有在沙箱启动真实CLI任务。记录清单为30份（用户报告22项退出0、6项退出1，另2份catalog）；SHA-256与行数见recording-manifest.json。原文件保持不变，新增offline-*是本轮回归夹具，不能混入首批实测。

- 先新增verify-regressions，旧logger在SDK payload含event时覆盖信封，实际断言失败、退出1（Red）；修订为data信封后相同断言通过（Green）。
- verify-regressions另验证失败stdout仅一行、不含伪造的私有标记；预期取消必须同时匹配本地请求/abort/已知异常，其他错误不能吞；RPC接受不能算活跃；import-only公开入口及缺产物分别可识别；辅助未启动或仅退出后结果不能算实时。
- verify-probes继续验证分段握手、退出后首段反例、脱敏与临时目录清理；RequestHub旧局部诊断仍可复跑，不代表产品审批Wire。
- 本轮最终运行ESLint、上述两组回归和RequestHub，均要求退出0。Sumi在文件定稿后另跑；最终结论以本次会话新回执为准，既有首轮PASS不替代本轮检查。
- 公开supervisor入口缺dist仍是本机可观察的前提缺口；探针给出构建提示，不在本轮构建产品或深引未公开实现。修订后的六项真实运行及新增对照未运行，命令见probes/README。
