# 首批真实录制索引与观察

用户在沙箱外 macOS 执行；版本为 Codex 0.171.0、Claude Code 2.1.333。原始录制保持不变。rc=0 只表示脚本结束，未覆盖的行为不能升级为已验证。另有两份 catalog 录制，用户本条退出码清单没有单独列它们。

旧录制是平铺信封；SDK stream_event 的 event 覆盖了信封 event；模型/命令列表数组展开为数字键。以下按实际结构复核，不从脱敏文本反推原文。新版脚本改为 schemaVersion=2/data 信封。

## claude-approval-1796131839825.jsonl

用户报告退出码：0；共 121 行。

- `claude-approval-1796131839825.jsonl:57`（11072ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-approval-1796131839825.jsonl:120`（16309ms）：{"hooks": 0, "after": true, "helperStarted": false, "helperFinished": false}

## claude-approval-1796131856444.jsonl

用户报告退出码：0；共 237 行。

- `claude-approval-1796131856444.jsonl:67`（8195ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-approval-1796131856444.jsonl:95`（10539ms）：真实权限回调；signalPresent=True，toolName=Write
- `claude-approval-1796131856444.jsonl:115`（11397ms）：真实权限回调；signalPresent=True，toolName=Write
- `claude-approval-1796131856444.jsonl:134`（12295ms）：真实权限回调；signalPresent=True，toolName=Write
- `claude-approval-1796131856444.jsonl:236`（18120ms）：{"hooks": 0, "after": false, "helperStarted": false, "helperFinished": false}

## claude-auto-1796132011160.jsonl

用户报告退出码：0；共 152 行。

- `claude-auto-1796132011160.jsonl:77`（11586ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-auto-1796132011160.jsonl:151`（16346ms）：{"hooks": 0, "after": true, "helperStarted": false, "helperFinished": false}

## claude-cancel-1796131874870.jsonl

用户报告退出码：1；共 81 行。

- `claude-cancel-1796131874870.jsonl:45`（6429ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-cancel-1796131874870.jsonl:78`（8432ms）：错误 name=AbortError code=None；自由错误文本不重建
- `claude-cancel-1796131874870.jsonl:79`（8433ms）：错误 name=Error code=[unsupported]；自由错误文本不重建

## claude-cancel-1796132075615.jsonl

用户报告退出码：1；共 4 行。

- `claude-cancel-1796132075615.jsonl:3`（451ms）：错误 name=Error code=ERR_PACKAGE_PATH_NOT_EXPORTED；自由错误文本不重建

## claude-catalog-1796131560323.jsonl

用户报告退出码：未单列（录制存在）；共 11 行。

- `claude-catalog-1796131560323.jsonl:6`（584ms）：模型行数=14
- `claude-catalog-1796131560323.jsonl:7`（584ms）：命令行数=75
- `claude-catalog-1796131560323.jsonl:8`（2498ms）：rate_limits_available=True，five_hour=None，seven_day={"utilization": 25, "resets_at": "2026-12-03T06:00:00.774641+00:00", "field-f6d3a119624e": null, "field-877bd360d78f": null, "field-73df974b24f5": null, "field-9b9a9839d872": null}
- `claude-catalog-1796131560323.jsonl:9`（2499ms）：{"hooks": 0, "after": false, "helperStarted": false, "helperFinished": false}

## claude-diff-1796132060332.jsonl

用户报告退出码：0；共 109 行。

- `claude-diff-1796132060332.jsonl:52`（10147ms）：external-write
- `claude-diff-1796132060332.jsonl:57`（10256ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-diff-1796132060332.jsonl:108`（14207ms）：{"hooks": 1, "after": false, "helperStarted": false, "helperFinished": false}

## claude-extension-1796131911503.jsonl

用户报告退出码：0；共 53 行。

- `claude-extension-1796131911503.jsonl:14`（7867ms）：真实权限回调；signalPresent=True，toolName={'redacted': True, 'length': 34, 'firstMarker': False, 'secondMarker': False}
- `claude-extension-1796131911503.jsonl:51`（10502ms）：{"after": false}
- `claude-extension-1796131911503.jsonl:52`（10502ms）：{"hooks": 0, "after": false, "helperStarted": false, "helperFinished": false}

## claude-extension-preallowed-1796131922315.jsonl

用户报告退出码：0；共 49 行。

- `claude-extension-preallowed-1796131922315.jsonl:14`（4773ms）：extension-executed
- `claude-extension-preallowed-1796131922315.jsonl:47`（7424ms）：{"after": true}
- `claude-extension-preallowed-1796131922315.jsonl:48`（7424ms）：{"hooks": 0, "after": false, "helperStarted": false, "helperFinished": false}

## claude-network-1796132045805.jsonl

用户报告退出码：0；共 143 行。

- `claude-network-1796132045805.jsonl:41`（6236ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-network-1796132045805.jsonl:141`（14221ms）：{"count": 0}
- `claude-network-1796132045805.jsonl:142`（14221ms）：{"hooks": 0, "after": false, "helperStarted": false, "helperFinished": false}

## claude-preallowed-1796131894132.jsonl

用户报告退出码：0；共 189 行。

- `claude-preallowed-1796131894132.jsonl:97`（11486ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-preallowed-1796131894132.jsonl:188`（17023ms）：{"hooks": 0, "after": true, "helperStarted": false, "helperFinished": false}

## claude-readonly-1796131959646.jsonl

用户报告退出码：0；共 84 行。

- `claude-readonly-1796131959646.jsonl:83`（9229ms）：{"hooks": 0, "after": false, "helperStarted": false, "helperFinished": false}

## claude-resume-1796131689810.jsonl

用户报告退出码：0；共 87 行。

- `claude-resume-1796131689810.jsonl:30`（5663ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-resume-1796131689810.jsonl:72`（39150ms）：{"hooks": 0, "after": false, "helperStarted": true, "helperFinished": false}

## claude-stream-1796131627084.jsonl

用户报告退出码：0；共 65 行。

- `claude-stream-1796131627084.jsonl:32`（6144ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-stream-1796131627084.jsonl:64`（39209ms）：{"hooks": 0, "after": false, "helperStarted": true, "helperFinished": false}

## claude-stream-1796132074853.jsonl

用户报告退出码：1；共 4 行。

- `claude-stream-1796132074853.jsonl:3`（449ms）：错误 name=Error code=ERR_PACKAGE_PATH_NOT_EXPORTED；自由错误文本不重建

## claude-timeout-1796131883618.jsonl

用户报告退出码：1；共 71 行。

- `claude-timeout-1796131883618.jsonl:57`（7134ms）：真实权限回调；signalPresent=True，toolName=Bash
- `claude-timeout-1796131883618.jsonl:68`（10136ms）：错误 name=AbortError code=None；自由错误文本不重建
- `claude-timeout-1796131883618.jsonl:69`（10137ms）：错误 name=Error code=[unsupported]；自由错误文本不重建

## codex-approval-1796131732324.jsonl

用户报告退出码：0；共 178 行。

- `codex-approval-1796131732324.jsonl:11`（220ms）：thread/started opaque-2
- `codex-approval-1796131732324.jsonl:74`（11695ms）：item/commandExecution/requestApproval
- `codex-approval-1796131732324.jsonl:75`（11695ms）：审批回复={"decision": "accept"}
- `codex-approval-1796131732324.jsonl:76`（11696ms）：serverRequest/resolved
- `codex-approval-1796131732324.jsonl:87`（17061ms）：item/commandExecution/requestApproval
- `codex-approval-1796131732324.jsonl:88`（17061ms）：审批回复={"decision": "accept"}
- `codex-approval-1796131732324.jsonl:89`（17061ms）：serverRequest/resolved
- `codex-approval-1796131732324.jsonl:175`（20006ms）：终态=completed
- `codex-approval-1796131732324.jsonl:176`（20026ms）：{"before": false, "after": true, "helperStarted": false, "helperFinished": false}

## codex-approval-1796131752644.jsonl

用户报告退出码：0；共 172 行。

- `codex-approval-1796131752644.jsonl:11`（196ms）：thread/started opaque-2
- `codex-approval-1796131752644.jsonl:75`（11960ms）：item/commandExecution/requestApproval
- `codex-approval-1796131752644.jsonl:76`（11960ms）：审批回复={"decision": "decline"}
- `codex-approval-1796131752644.jsonl:77`（11963ms）：serverRequest/resolved
- `codex-approval-1796131752644.jsonl:91`（17125ms）：item/commandExecution/requestApproval
- `codex-approval-1796131752644.jsonl:92`（17125ms）：审批回复={"decision": "decline"}
- `codex-approval-1796131752644.jsonl:93`（17125ms）：serverRequest/resolved
- `codex-approval-1796131752644.jsonl:169`（19596ms）：终态=completed
- `codex-approval-1796131752644.jsonl:170`（19616ms）：{"before": false, "after": false, "helperStarted": false, "helperFinished": false}

## codex-approval-1796131772555.jsonl

用户报告退出码：0；共 80 行。

- `codex-approval-1796131772555.jsonl:10`（210ms）：thread/started opaque-2
- `codex-approval-1796131772555.jsonl:69`（10524ms）：item/commandExecution/requestApproval
- `codex-approval-1796131772555.jsonl:70`（10524ms）：审批回复={"decision": "cancel"}
- `codex-approval-1796131772555.jsonl:71`（10524ms）：serverRequest/resolved
- `codex-approval-1796131772555.jsonl:77`（10540ms）：终态=interrupted
- `codex-approval-1796131772555.jsonl:78`（10563ms）：{"before": false, "after": false, "helperStarted": false, "helperFinished": false}

## codex-auto-1796131969181.jsonl

用户报告退出码：0；共 219 行。

- `codex-auto-1796131969181.jsonl:11`（217ms）：thread/started opaque-2
- `codex-auto-1796131969181.jsonl:216`（41671ms）：终态=completed
- `codex-auto-1796131969181.jsonl:217`（41685ms）：{"before": false, "after": true, "helperStarted": false, "helperFinished": false}

## codex-cancel-1796131828401.jsonl

用户报告退出码：0；共 84 行。

- `codex-cancel-1796131828401.jsonl:11`（235ms）：thread/started opaque-2
- `codex-cancel-1796131828401.jsonl:72`（11065ms）：item/commandExecution/requestApproval
- `codex-cancel-1796131828401.jsonl:73`（11085ms）：{"count": 1}
- `codex-cancel-1796131828401.jsonl:79`（11102ms）：终态=interrupted
- `codex-cancel-1796131828401.jsonl:80`（11102ms）：serverRequest/resolved
- `codex-cancel-1796131828401.jsonl:81`（11129ms）：{"late": true}
- `codex-cancel-1796131828401.jsonl:82`（11129ms）：{"before": false, "after": false, "helperStarted": false, "helperFinished": false}

## codex-catalog-1796131557528.jsonl

用户报告退出码：未单列（录制存在）；共 13 行。

- `codex-catalog-1796131557528.jsonl:9`（2503ms）：窗口={"usedPercent": 99, "windowDurationMins": 10080, "resetsAt": 1796291405}；secondary=None
- `codex-catalog-1796131557528.jsonl:11`（2505ms）：模型行数=10；nextCursor=None

## codex-duplicate-1796131796554.jsonl

用户报告退出码：0；共 177 行。

- `codex-duplicate-1796131796554.jsonl:11`（211ms）：thread/started opaque-2
- `codex-duplicate-1796131796554.jsonl:74`（11084ms）：item/commandExecution/requestApproval
- `codex-duplicate-1796131796554.jsonl:75`（11084ms）：审批回复={"decision": "decline"}
- `codex-duplicate-1796131796554.jsonl:76`（11084ms）：审批回复={"decision": "decline"}
- `codex-duplicate-1796131796554.jsonl:77`（11085ms）：serverRequest/resolved
- `codex-duplicate-1796131796554.jsonl:91`（16501ms）：item/commandExecution/requestApproval
- `codex-duplicate-1796131796554.jsonl:92`（16501ms）：审批回复={"decision": "decline"}
- `codex-duplicate-1796131796554.jsonl:93`（16501ms）：审批回复={"decision": "decline"}
- `codex-duplicate-1796131796554.jsonl:94`（16501ms）：serverRequest/resolved
- `codex-duplicate-1796131796554.jsonl:174`（18937ms）：终态=completed
- `codex-duplicate-1796131796554.jsonl:175`（18954ms）：{"before": false, "after": false, "helperStarted": false, "helperFinished": false}

## codex-multi-1796131666598.jsonl

用户报告退出码：1；共 50 行。

- `codex-multi-1796131666598.jsonl:11`（446ms）：thread/started opaque-2
- `codex-multi-1796131666598.jsonl:21`（471ms）：thread/started opaque-4
- `codex-multi-1796131666598.jsonl:31`（491ms）：thread/started opaque-5
- `codex-multi-1796131666598.jsonl:47`（531ms）：RPC error=-32600，id=8
- `codex-multi-1796131666598.jsonl:48`（532ms）：错误 name=Error code=[unsupported]；自由错误文本不重建

## codex-network-1796132027813.jsonl

用户报告退出码：0；共 125 行。

- `codex-network-1796132027813.jsonl:11`（204ms）：thread/started opaque-2
- `codex-network-1796132027813.jsonl:74`（14913ms）：item/commandExecution/requestApproval
- `codex-network-1796132027813.jsonl:75`（14914ms）：审批回复={"decision": "decline"}
- `codex-network-1796132027813.jsonl:76`（14914ms）：serverRequest/resolved
- `codex-network-1796132027813.jsonl:121`（17673ms）：终态=completed
- `codex-network-1796132027813.jsonl:122`（17681ms）：{"count": 0}
- `codex-network-1796132027813.jsonl:123`（17681ms）：{"before": false, "after": false, "helperStarted": false, "helperFinished": false}

## codex-permissions-1796131783413.jsonl

用户报告退出码：0；共 96 行。

- `codex-permissions-1796131783413.jsonl:11`（214ms）：thread/started opaque-2
- `codex-permissions-1796131783413.jsonl:57`（10906ms）：item/commandExecution/requestApproval
- `codex-permissions-1796131783413.jsonl:58`（10906ms）：审批回复={"decision": "decline"}
- `codex-permissions-1796131783413.jsonl:59`（10906ms）：serverRequest/resolved
- `codex-permissions-1796131783413.jsonl:93`（12845ms）：终态=completed
- `codex-permissions-1796131783413.jsonl:94`（12848ms）：{"before": false, "after": false, "helperStarted": false, "helperFinished": false}

## codex-readonly-1796131930084.jsonl

用户报告退出码：0；共 232 行。

- `codex-readonly-1796131930084.jsonl:12`（3094ms）：thread/started opaque-2
- `codex-readonly-1796131930084.jsonl:71`（14583ms）：item/commandExecution/requestApproval
- `codex-readonly-1796131930084.jsonl:72`（14583ms）：审批回复={"decision": "decline"}
- `codex-readonly-1796131930084.jsonl:73`（14585ms）：serverRequest/resolved
- `codex-readonly-1796131930084.jsonl:126`（21472ms）：item/commandExecution/requestApproval
- `codex-readonly-1796131930084.jsonl:127`（21472ms）：审批回复={"decision": "decline"}
- `codex-readonly-1796131930084.jsonl:128`（21472ms）：serverRequest/resolved
- `codex-readonly-1796131930084.jsonl:138`（24609ms）：item/commandExecution/requestApproval
- `codex-readonly-1796131930084.jsonl:139`（24609ms）：审批回复={"decision": "decline"}
- `codex-readonly-1796131930084.jsonl:140`（24609ms）：serverRequest/resolved
- `codex-readonly-1796131930084.jsonl:229`（29242ms）：终态=completed
- `codex-readonly-1796131930084.jsonl:230`（29249ms）：{"before": false, "after": false, "helperStarted": false, "helperFinished": false}

## codex-recovery-1796131667437.jsonl

用户报告退出码：0；共 98 行。

- `codex-recovery-1796131667437.jsonl:11`（262ms）：thread/started opaque-2
- `codex-recovery-1796131667437.jsonl:69`（12400ms）：{"resumed": true}
- `codex-recovery-1796131667437.jsonl:95`（22055ms）：终态=completed
- `codex-recovery-1796131667437.jsonl:96`（22081ms）：{"before": false, "after": false, "helperStarted": true, "helperFinished": false}

## codex-stream-1796131578549.jsonl

用户报告退出码：1；共 56 行。

- `codex-stream-1796131578549.jsonl:12`（3204ms）：thread/started opaque-2
- `codex-stream-1796131578549.jsonl:53`（48232ms）：错误 name=Error code=[unsupported]；自由错误文本不重建

## codex-timeout-1796131815889.jsonl

用户报告退出码：0；共 101 行。

- `codex-timeout-1796131815889.jsonl:11`（308ms）：thread/started opaque-2
- `codex-timeout-1796131815889.jsonl:89`（12156ms）：item/commandExecution/requestApproval
- `codex-timeout-1796131815889.jsonl:90`（12166ms）：{"count": 1}
- `codex-timeout-1796131815889.jsonl:96`（12186ms）：终态=interrupted
- `codex-timeout-1796131815889.jsonl:97`（12187ms）：serverRequest/resolved
- `codex-timeout-1796131815889.jsonl:98`（12213ms）：{"late": true}
- `codex-timeout-1796131815889.jsonl:99`（12213ms）：{"before": false, "after": false, "helperStarted": false, "helperFinished": false}
