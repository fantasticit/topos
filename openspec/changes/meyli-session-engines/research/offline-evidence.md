# 离线字段索引

路径以仓库根目录为基准。冒号后的数字为本次快照的实际行号；声明只证明数据形状。SDK 符号另见 verification.md。

## v1/InitializeParams

必需字段：`clientInfo`（无则未声明）。

| 字段           | 出处                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------ |
| `capabilities` | `openspec/changes/meyli-session-engines/research/codex-schema/v1/InitializeParams.json:73` |
| `clientInfo`   | `openspec/changes/meyli-session-engines/research/codex-schema/v1/InitializeParams.json:83` |

## v1/InitializeResponse

必需字段：`codexHome, platformFamily, platformOs, userAgent`（无则未声明）。

| 字段             | 出处                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `codexHome`      | `openspec/changes/meyli-session-engines/research/codex-schema/v1/InitializeResponse.json:10` |
| `platformFamily` | `openspec/changes/meyli-session-engines/research/codex-schema/v1/InitializeResponse.json:18` |
| `platformOs`     | `openspec/changes/meyli-session-engines/research/codex-schema/v1/InitializeResponse.json:22` |
| `userAgent`      | `openspec/changes/meyli-session-engines/research/codex-schema/v1/InitializeResponse.json:26` |

## CommandExecutionRequestApprovalParams

必需字段：`itemId, startedAtMs, threadId, turnId`（无则未声明）。

| 字段                              | 出处                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `approvalId`                      | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:546` |
| `command`                         | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:87`  |
| `commandActions`                  | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:560` |
| `cwd`                             | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:570` |
| `environmentId`                   | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:581` |
| `itemId`                          | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:589` |
| `kind`                            | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:382` |
| `networkApprovalContext`          | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:601` |
| `proposedExecpolicyAmendment`     | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:612` |
| `proposedNetworkPolicyAmendments` | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:622` |
| `reason`                          | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:632` |
| `startedAtMs`                     | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:639` |
| `threadId`                        | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:644` |
| `turnId`                          | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalParams.json:647` |

## CommandExecutionRequestApprovalResponse

必需字段：`decision`（无则未声明）。

| 字段       | 出处                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| `decision` | `openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalResponse.json:107` |

## FileChangeRequestApprovalParams

必需字段：`itemId, startedAtMs, threadId, turnId`（无则未声明）。

| 字段          | 出处                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| `grantRoot`   | `openspec/changes/meyli-session-engines/research/codex-schema/FileChangeRequestApprovalParams.json:4`  |
| `itemId`      | `openspec/changes/meyli-session-engines/research/codex-schema/FileChangeRequestApprovalParams.json:11` |
| `reason`      | `openspec/changes/meyli-session-engines/research/codex-schema/FileChangeRequestApprovalParams.json:14` |
| `startedAtMs` | `openspec/changes/meyli-session-engines/research/codex-schema/FileChangeRequestApprovalParams.json:21` |
| `threadId`    | `openspec/changes/meyli-session-engines/research/codex-schema/FileChangeRequestApprovalParams.json:26` |
| `turnId`      | `openspec/changes/meyli-session-engines/research/codex-schema/FileChangeRequestApprovalParams.json:29` |

## FileChangeRequestApprovalResponse

必需字段：`decision`（无则未声明）。

| 字段       | 出处                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| `decision` | `openspec/changes/meyli-session-engines/research/codex-schema/FileChangeRequestApprovalResponse.json:38` |

## PermissionsRequestApprovalParams

必需字段：`cwd, itemId, permissions, startedAtMs, threadId, turnId`（无则未声明）。

| 字段            | 出处                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| `cwd`           | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalParams.json:292` |
| `environmentId` | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalParams.json:295` |
| `itemId`        | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalParams.json:302` |
| `permissions`   | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalParams.json:305` |
| `reason`        | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalParams.json:308` |
| `startedAtMs`   | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalParams.json:314` |
| `threadId`      | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalParams.json:319` |
| `turnId`        | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalParams.json:322` |

## PermissionsRequestApprovalResponse

必需字段：`permissions`（无则未声明）。

| 字段               | 出处                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `permissions`      | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalResponse.json:298` |
| `scope`            | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalResponse.json:301` |
| `strictAutoReview` | `openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalResponse.json:309` |

## v2/ThreadStartParams

必需字段：``（无则未声明）。

| 字段                    | 出处                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| `approvalPolicy`        | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:305` |
| `approvalsReviewer`     | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:315` |
| `baseInstructions`      | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:326` |
| `config`                | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:332` |
| `cwd`                   | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:280` |
| `developerInstructions` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:345` |
| `ephemeral`             | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:351` |
| `model`                 | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:357` |
| `modelProvider`         | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:363` |
| `personality`           | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:369` |
| `sandbox`               | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:380` |
| `serviceName`           | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:390` |
| `serviceTier`           | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:396` |
| `sessionStartSource`    | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:402` |
| `threadSource`          | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:412` |

## v2/ThreadStartResponse

必需字段：`approvalPolicy, approvalsReviewer, cwd, model, modelProvider, sandbox, thread`（无则未声明）。

| 字段                 | 出处                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `approvalPolicy`     | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:3422` |
| `approvalsReviewer`  | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:3425` |
| `cwd`                | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:1620` |
| `disabledPluginIds`  | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:3436` |
| `instructionSources` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:3444` |
| `model`              | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:1663` |
| `modelProvider`      | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:1670` |
| `reasoningEffort`    | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:1713` |
| `sandbox`            | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:3468` |
| `serviceTier`        | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:3476` |
| `thread`             | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartResponse.json:3482` |

## v2/TurnStartParams

必需字段：`input, threadId`（无则未声明）。

| 字段                  | 出处                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `approvalPolicy`      | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:806` |
| `approvalsReviewer`   | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:817` |
| `clientUserMessageId` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:828` |
| `cwd`                 | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:530` |
| `disabledPluginIds`   | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:841` |
| `effort`              | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:851` |
| `input`               | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:862` |
| `model`               | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:486` |
| `outputSchema`        | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:875` |
| `parentTurnId`        | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:878` |
| `personality`         | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:885` |
| `rootTurnId`          | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:896` |
| `sandboxPolicy`       | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:903` |
| `serviceTier`         | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:914` |
| `serviceTierForTurn`  | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:921` |
| `summary`             | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:928` |
| `threadId`            | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:939` |
| `toolOutput`          | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:942` |
| `turnTrigger`         | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnStartParams.json:952` |

## v2/TurnInterruptParams

必需字段：`threadId, turnId`（无则未声明）。

| 字段       | 出处                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------- |
| `threadId` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnInterruptParams.json:4` |
| `turnId`   | `openspec/changes/meyli-session-engines/research/codex-schema/v2/TurnInterruptParams.json:7` |

## v2/ThreadResumeParams

必需字段：`threadId`（无则未声明）。

| 字段                    | 出处                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `approvalPolicy`        | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1630` |
| `approvalsReviewer`     | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1640` |
| `baseInstructions`      | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1651` |
| `config`                | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1657` |
| `cwd`                   | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1664` |
| `developerInstructions` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1670` |
| `excludeTurns`          | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1676` |
| `model`                 | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1680` |
| `modelProvider`         | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1687` |
| `personality`           | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1693` |
| `sandbox`               | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1704` |
| `serviceTier`           | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1714` |
| `threadId`              | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadResumeParams.json:1720` |

## v2/CommandExecutionOutputDeltaNotification

必需字段：`delta, itemId, threadId, turnId`（无则未声明）。

| 字段       | 出处                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------- |
| `delta`    | `openspec/changes/meyli-session-engines/research/codex-schema/v2/CommandExecutionOutputDeltaNotification.json:4`  |
| `itemId`   | `openspec/changes/meyli-session-engines/research/codex-schema/v2/CommandExecutionOutputDeltaNotification.json:7`  |
| `threadId` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/CommandExecutionOutputDeltaNotification.json:10` |
| `turnId`   | `openspec/changes/meyli-session-engines/research/codex-schema/v2/CommandExecutionOutputDeltaNotification.json:13` |

## v2/GetAccountRateLimitsResponse

必需字段：`rateLimits`（无则未声明）。

| 字段                    | 出处                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `accountId`             | `openspec/changes/meyli-session-engines/research/codex-schema/v2/GetAccountRateLimitsResponse.json:290` |
| `ordinaryUsageAllowed`  | `openspec/changes/meyli-session-engines/research/codex-schema/v2/GetAccountRateLimitsResponse.json:297` |
| `rateLimitResetCredits` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/GetAccountRateLimitsResponse.json:304` |
| `rateLimitUpsell`       | `openspec/changes/meyli-session-engines/research/codex-schema/v2/GetAccountRateLimitsResponse.json:314` |
| `rateLimits`            | `openspec/changes/meyli-session-engines/research/codex-schema/v2/GetAccountRateLimitsResponse.json:317` |
| `rateLimitsByLimitId`   | `openspec/changes/meyli-session-engines/research/codex-schema/v2/GetAccountRateLimitsResponse.json:325` |

## v2/AccountRateLimitsUpdatedNotification

必需字段：`rateLimits`（无则未声明）。

| 字段         | 出处                                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------------------- |
| `rateLimits` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/AccountRateLimitsUpdatedNotification.json:205` |

## v2/ModelListParams

必需字段：``（无则未声明）。

| 字段            | 出处                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------- |
| `cursor`        | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ModelListParams.json:4`  |
| `includeHidden` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ModelListParams.json:11` |
| `limit`         | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ModelListParams.json:18` |
| `modelProvider` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ModelListParams.json:27` |

## v2/ModelListResponse

必需字段：`data`（无则未声明）。

| 字段         | 出处                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------- |
| `data`       | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ModelListResponse.json:289` |
| `nextCursor` | `openspec/changes/meyli-session-engines/research/codex-schema/v2/ModelListResponse.json:295` |

## ServerRequest 方法

- `item/commandExecution/requestApproval`：`openspec/changes/meyli-session-engines/research/codex-schema/ServerRequest.json:1871`
- `item/fileChange/requestApproval`：`openspec/changes/meyli-session-engines/research/codex-schema/ServerRequest.json:1896`
- `item/permissions/requestApproval`：`openspec/changes/meyli-session-engines/research/codex-schema/ServerRequest.json:1971`

## ClientRequest 方法

- `initialize`：`openspec/changes/meyli-session-engines/research/codex-schema/ClientRequest.json:6669`
- `thread/start`：`openspec/changes/meyli-session-engines/research/codex-schema/ClientRequest.json:6694`
- `thread/resume`：`openspec/changes/meyli-session-engines/research/codex-schema/ClientRequest.json:6718`
- `turn/start`：`openspec/changes/meyli-session-engines/research/codex-schema/ClientRequest.json:8183`
- `turn/interrupt`：`openspec/changes/meyli-session-engines/research/codex-schema/ClientRequest.json:8231`
- `model/list`：`openspec/changes/meyli-session-engines/research/codex-schema/ClientRequest.json:8279`
- `account/rateLimits/read`：`openspec/changes/meyli-session-engines/research/codex-schema/ClientRequest.json:8814`

## ServerNotification 方法

- `account/rateLimits/updated`：`openspec/changes/meyli-session-engines/research/codex-schema/ServerNotification.json:8739`
- `item/commandExecution/outputDelta`：`openspec/changes/meyli-session-engines/research/codex-schema/ServerNotification.json:8518`
- `serverRequest/resolved`：`openspec/changes/meyli-session-engines/research/codex-schema/ServerNotification.json:8599`

## CommandExecutionApprovalDecision

出处：`openspec/changes/meyli-session-engines/research/codex-schema/CommandExecutionRequestApprovalResponse.json:4`

```json
{
  "oneOf": [
    {
      "description": "User approved the command.",
      "enum": ["accept"],
      "type": "string"
    },
    {
      "description": "User approved the command and future prompts in the same session-scoped approval cache should run without prompting.",
      "enum": ["acceptForSession"],
      "type": "string"
    },
    {
      "additionalProperties": false,
      "description": "User approved the command, and wants to apply the proposed execpolicy amendment so future matching commands can run without prompting.",
      "properties": {
        "acceptWithExecpolicyAmendment": {
          "properties": {
            "execpolicy_amendment": {
              "items": {
                "type": "string"
              },
              "type": "array"
            }
          },
          "required": ["execpolicy_amendment"],
          "type": "object"
        }
      },
      "required": ["acceptWithExecpolicyAmendment"],
      "title": "AcceptWithExecpolicyAmendmentCommandExecutionApprovalDecision",
      "type": "object"
    },
    {
      "additionalProperties": false,
      "description": "User chose a persistent network policy rule (allow/deny) for this host.",
      "properties": {
        "applyNetworkPolicyAmendment": {
          "properties": {
            "network_policy_amendment": {
              "$ref": "#/definitions/NetworkPolicyAmendment"
            }
          },
          "required": ["network_policy_amendment"],
          "type": "object"
        }
      },
      "required": ["applyNetworkPolicyAmendment"],
      "title": "ApplyNetworkPolicyAmendmentCommandExecutionApprovalDecision",
      "type": "object"
    },
    {
      "description": "User denied the command. The agent will continue the turn.",
      "enum": ["decline"],
      "type": "string"
    },
    {
      "description": "User denied the command. The turn will also be immediately interrupted.",
      "enum": ["cancel"],
      "type": "string"
    }
  ]
}
```

## FileChangeApprovalDecision

出处：`openspec/changes/meyli-session-engines/research/codex-schema/FileChangeRequestApprovalResponse.json:4`

```json
{
  "oneOf": [
    {
      "description": "User approved the file changes.",
      "enum": ["accept"],
      "type": "string"
    },
    {
      "description": "User approved the file changes and future changes to the same files should run without prompting.",
      "enum": ["acceptForSession"],
      "type": "string"
    },
    {
      "description": "User denied the file changes. The agent will continue the turn.",
      "enum": ["decline"],
      "type": "string"
    },
    {
      "description": "User denied the file changes. The turn will also be immediately interrupted.",
      "enum": ["cancel"],
      "type": "string"
    }
  ]
}
```

## PermissionGrantScope

出处：`openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalResponse.json:289`

```json
{
  "enum": ["turn", "session"],
  "type": "string"
}
```

## GrantedPermissionProfile

出处：`openspec/changes/meyli-session-engines/research/codex-schema/PermissionsRequestApprovalResponse.json:261`

```json
{
  "properties": {
    "fileSystem": {
      "anyOf": [
        {
          "$ref": "#/definitions/AdditionalFileSystemPermissions"
        },
        {
          "type": "null"
        }
      ]
    },
    "network": {
      "anyOf": [
        {
          "$ref": "#/definitions/AdditionalNetworkPermissions"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "type": "object"
}
```

## SandboxMode

出处：`openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:231`

```json
{
  "enum": ["read-only", "workspace-write", "danger-full-access"],
  "type": "string"
}
```

## AskForApproval

出处：`openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:17`

```json
{
  "oneOf": [
    {
      "enum": ["untrusted", "on-request", "never"],
      "type": "string"
    },
    {
      "additionalProperties": false,
      "properties": {
        "granular": {
          "properties": {
            "mcp_elicitations": {
              "type": "boolean"
            },
            "request_permissions": {
              "default": false,
              "type": "boolean"
            },
            "rules": {
              "type": "boolean"
            },
            "sandbox_approval": {
              "type": "boolean"
            },
            "skill_approval": {
              "default": false,
              "type": "boolean"
            }
          },
          "required": ["mcp_elicitations", "rules", "sandbox_approval"],
          "type": "object"
        }
      },
      "required": ["granular"],
      "title": "GranularAskForApproval",
      "type": "object"
    }
  ]
}
```

## ApprovalsReviewer

出处：`openspec/changes/meyli-session-engines/research/codex-schema/v2/ThreadStartParams.json:8`

```json
{
  "description": "Configures who approval requests are routed to for review. Examples include sandbox escapes, blocked network access, MCP approval prompts, and ARC escalations. Defaults to `user`. `auto_review` uses a carefully prompted subagent to gather relevant context and apply a risk-based decision framework before approving or denying the request. The legacy value `guardian_subagent` is accepted for compatibility.",
  "enum": ["user", "auto_review", "guardian_subagent"],
  "type": "string"
}
```

## InitializeCapabilities

出处：`openspec/changes/meyli-session-engines/research/codex-schema/v1/InitializeParams.json:25`

```json
{
  "description": "Client-declared capabilities negotiated during initialize.",
  "properties": {
    "experimentalApi": {
      "default": false,
      "description": "Opt into receiving experimental API methods and fields.",
      "type": "boolean"
    },
    "explicitGatewayOauth": {
      "description": "Use explicit gateway OAuth login instead of automatic browser authorization. Applies to this app-server's gateway runtime; later connections cannot undo it.",
      "type": "boolean"
    },
    "extensions": {
      "additionalProperties": true,
      "description": "MCP extension settings declared by the app-server client.",
      "type": ["object", "null"]
    },
    "mcpServerOpenaiFormElicitation": {
      "description": "Legacy opt-in for the `openai/form` MCP extension.\n\nNew clients should declare `openai/form` in [`Self::extensions`].",
      "type": "boolean"
    },
    "optOutNotificationMethods": {
      "description": "Exact notification method names that should be suppressed for this connection (for example `thread/started`).",
      "items": {
        "type": "string"
      },
      "type": ["array", "null"]
    },
    "requestAttestation": {
      "default": false,
      "description": "Opt into `attestation/generate` requests for upstream `x-oai-attestation`.",
      "type": "boolean"
    },
    "requiredHumanApproval": {
      "description": "Present `humanCommand` approvals to a person and return only a one-time decision. Requires `experimentalApi`. Pending requests can be replayed to compatible clients.",
      "type": "boolean"
    }
  },
  "type": "object"
}
```

## RateLimitWindow

出处：`openspec/changes/meyli-session-engines/research/codex-schema/v2/GetAccountRateLimitsResponse.json:237`

```json
{
  "properties": {
    "resetsAt": {
      "format": "int64",
      "type": ["integer", "null"]
    },
    "usedPercent": {
      "format": "int32",
      "type": "integer"
    },
    "windowDurationMins": {
      "format": "int64",
      "type": ["integer", "null"]
    }
  },
  "required": ["usedPercent"],
  "type": "object"
}
```

## RateLimitSnapshot

出处：`openspec/changes/meyli-session-engines/research/codex-schema/v2/GetAccountRateLimitsResponse.json:146`

```json
{
  "properties": {
    "credits": {
      "anyOf": [
        {
          "$ref": "#/definitions/CreditsSnapshot"
        },
        {
          "type": "null"
        }
      ]
    },
    "individualLimit": {
      "anyOf": [
        {
          "$ref": "#/definitions/SpendControlLimitSnapshot"
        },
        {
          "type": "null"
        }
      ]
    },
    "limitId": {
      "type": ["string", "null"]
    },
    "limitName": {
      "type": ["string", "null"]
    },
    "normalModelSlug": {
      "description": "Normal model whose display name and reasoning options describe this quota alias.",
      "type": ["string", "null"]
    },
    "planType": {
      "anyOf": [
        {
          "$ref": "#/definitions/PlanType"
        },
        {
          "type": "null"
        }
      ]
    },
    "primary": {
      "anyOf": [
        {
          "$ref": "#/definitions/RateLimitWindow"
        },
        {
          "type": "null"
        }
      ]
    },
    "rateLimitReachedType": {
      "anyOf": [
        {
          "$ref": "#/definitions/RateLimitReachedType"
        },
        {
          "type": "null"
        }
      ]
    },
    "secondary": {
      "anyOf": [
        {
          "$ref": "#/definitions/RateLimitWindow"
        },
        {
          "type": "null"
        }
      ]
    },
    "spendControlReached": {
      "description": "Backend-reported spend-control state. `None` is unavailable, not a sparse-update recovery.",
      "type": ["boolean", "null"]
    }
  },
  "type": "object"
}
```
