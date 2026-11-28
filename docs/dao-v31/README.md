# 道·AI V3.1 API 契约

契约版本 **3.1.0**，初始投影版本 **1.0.0**。M0 发布 [共享 TypeScript 入口](../../src/contracts/dao-v31/index.ts)、[OpenAPI 3.1](openapi.json) 和 [JSON Schema 2020-12](schemas.json)。前端可用 `DaoRequestBody<OperationId>`、`DaoResponseData<OperationId>`、`DaoPathParams<OperationId>`、`DaoQuery<OperationId>`、`ApiEnvelope<T>`、`DaoStreamFrames` 和 `DaoChatFrames` 建立类型化客户端或 Mock。OpenAPI 的 `x-dao-milestone` 标注各操作首次实现阶段。

使用 Node 22.20 在项目根执行 `node src/dao-v31/publishContracts.ts` 重新生成两份契约文档。新增可选字段走次版本，删除必填字段、改变既有字段语义或取消已承诺的事件走主版本。客户端应容忍响应中新增的字段和未识别的 SSE 事件名。投影版本独立于 HTTP 契约演进，回放必须选用明确的投影版本和参数快照。

## M1 本地联调

M1 已启用健康、授权列表与更新、手动记录、观察列表、溯源、状态快照、事件日志、运行时 SSE 和备份导出与恢复，共 11 个 REST/SSE 操作。其它操作按 OpenAPI 的 `x-dao-milestone` 交付。服务端已具备内部删除栅栏，公用四类 `ForgetRequest` 接口安排在 M3。

M2a 的情绪投影、调节状态、情绪溯源以及 A/B1/B2/C/D 指标由现有 `GET /api/dao/state/snapshot` 返回。实时进度走 `track_update`。B1 冷启动或查询超时可返回空召回并标记降级，前端按现有轨道字段显示。四轨运行时为服务端内部入口，公开对话按计划在 M3 接入。 [M2a 验收](V3.1-M2a.md)

M2b 启用任务提交、列表、审批、取消和责任账本查询，实时进度使用 `task_status`。 [M2b 验收](V3.1-M2b.md)

M3 上线治理、心理分析和对话流。 [M3 验收](V3.1-M3.md)

M4 上线用户画像读取和审阅。 [M4 验收](V3.1-M4.md)

M5 上线 Replay、实验快照、人工晋升和 Obsidian 导出。冻结的 26 个 REST/SSE 操作均已启用。SQLite 健康检查的 `schemaVersion` 为 `6`，HTTP 契约保持 `3.1.0`。 [M5 验收](V3.1-M5.md)

在项目根目录打开 PowerShell，使用 Node 22.20 或该大版本的更新补丁。设置会话签名密钥与本地所有者，再签发 15 分钟的限定作用域令牌并启动开发服务。

```powershell
$env:DAO_OWNER_ID = 'local-owner'
$env:DAO_SESSION_SECRET = node -p "require('node:crypto').randomBytes(32).toString('hex')"
node src/dao-v31/sessionAuth.ts prod local-character local-session 900
npm.cmd run dev
```

同一终端里的签发命令和服务器须使用相同的 `DAO_SESSION_SECRET` 与 `DAO_OWNER_ID`。需要从另一个终端续签时，通过本机环境或私有的环境变量文件加载同一配置。令牌最长期限为 3600 秒。签发脚本依次接收环境、角色 ID、会话 ID 和可选时长。SQLite 默认保存在用户目录下的 `.emotion-ai/dao/`。可用 `DAO_DB_DIR` 指定代码目录之外的私有目录。签名密钥或身份未配置时，DAO 路由返回 503。

前端联调在同源开发服务上使用签发命令打印的短期令牌，以内存变量传给请求。示例采用上面的角色和会话 ID。签名密钥仅供服务端和本地签发器使用。

```ts
const headers = {
  Authorization: `Bearer ${devSessionToken}`,
  'X-Dao-Env': 'prod',
  'X-Dao-Character-Id': 'local-character',
  'X-Dao-Session-Id': 'local-session',
};
const health = await fetch('/api/dao/health', { headers }).then((response) => response.json());
```

使用 `PUT /api/dao/consents/UserProvided` 提交生活记录来源的授权，首次将 `expectedConsentVersion` 设为 `0`。写入附带每次操作唯一的 `Idempotency-Key`，网络重试沿用原键。取得新版本后，将它放入 `POST /api/dao/data/records` 的 `expectedConsentVersion`。记录所用的 `sourceId`、类别、敏感度与用途必须匹配授权。手动记录需要读取和上传权限，生成和查看观察还需要分析权限。未授权的数据视图返回 403。

## M2b 任务沙箱联调

官方 API、Android 原生和 Mika 三种路线在本阶段都使用本地模拟适配器，成功结果含 `simulated: true`。用上面的 Bearer 令牌和作用域标头建立订阅，然后提交任务。以草稿为例，先对 `sandbox.notes` 写入两条授权，路径依次为 `PUT /api/dao/consents/DeviceUsage` 和 `PUT /api/dao/consents/UserProvided`。两条授权的 `sourceId` 均为 `sandbox.notes`，`sensitivity` 为 `Personal`，`collectionMode` 为 `on_demand`，`purposes` 为 `["task-execution"]`。应用授权开启 `allowRead`，草稿数据授权开启 `allowRead` 和 `allowUpload`。每次写入使用上一次返回的授权版本和新的幂等键。

若当前 `consentVersion` 为 `2`，向 `POST /api/dao/tasks` 提交以下 JSON。

```json
{
  "request": {
    "intent": "draft.prepare",
    "targetApp": "sandbox.notes",
    "inputs": { "title": "周计划" }
  },
  "expectedConsentVersion": 2
}
```

| 操作 | 使用方式 |
|---|---|
| `POST /api/dao/tasks` | 返回 HTTP 202 与 `TaskRecord`。读取 `data.status` 区分 `QUEUED`、`WAITING_APPROVAL`、`BLOCKED` 等状态。 |
| `GET /api/dao/tasks` | 可按 `status` 筛选，以 `limit` 和 `cursor` 翻页。 |
| `POST /api/dao/tasks/{taskId}/approve` | 对 `WAITING_APPROVAL` 的任务提交最新的 `expectedConsentVersion` 和新的幂等键。 |
| `POST /api/dao/tasks/{taskId}/cancel` | 提交最新的 `expectedConsentVersion` 和新的幂等键。已经派发的任务可能先进入 `UNKNOWN_RESULT`，服务端会独立核对模拟副作用。 |
| `GET /api/dao/orchestrator/ledger` | 可按 `taskId`、`goalId` 或两者组合筛选并翻页。账本记录角色、证据引用及已评估结果。 |

在 `GET /api/dao/stream` 中按 `task_status` 消费各阶段的 `TaskRecord`。断线后携带 `Last-Event-ID` 恢复，服务端按当前授权过滤结果。遇到 `UNKNOWN_RESULT` 时继续观察现有任务，维持原提交键以防重放产生新任务。无法确定结果时显示 `WAITING_USER_INPUT`。应用授权撤销后，已完成任务可显示历史状态，结果和状态帧中的证据引用会隐藏。

| 意图 | 沙箱应用及默认路线 | 任务数据范围 |
|---|---|---|
| `app.open` | `sandbox.notes`，原生优先 | `DeviceUsage / Personal` 读取 |
| `app.read` | `sandbox.notes`，Mika | `UserProvided / Personal` 读取，支持 `section: "overview"` |
| `draft.prepare` | `sandbox.notes`，Mika | `UserProvided / Personal` 读取和上传 |
| `calendar.create`、`calendar.update` | `sandbox.calendar`，官方 API 优先 | `CalendarTask / Personal` 读取和上传 |
| `reminder.create` | `sandbox.reminders`，原生 | `CalendarTask / Personal` 读取和上传 |
| `message.send`、`content.delete` | `sandbox.messages`、`sandbox.notes`，Mika | 分别为 `CommunicationSocial / Sensitive` 和 `UserProvided / Sensitive` 读取和上传 |
| `payment.execute`、`transfer.execute`、`account.change_credentials` | `sandbox.payments`、`sandbox.accounts` | Critical，始终进入 `BLOCKED` |

每个可执行动作都需要对应 App 的 `DeviceUsage / Personal` 读取权限。若授权用 `dataScope` 限制动作，须包含该意图。Low 可自动进入队列，Medium 和 High 需所有者审批。R25 的目标分解由服务端内部入口提供。Web Console 可通过任务状态和账本展示进度，并按 `goalId` 汇总。

## M3 对话、记忆与 Shadow 联调

对话可沿用 M1 本地签发的 Bearer 令牌。通过 `PUT /api/dao/consents/UserProvided` 为 `sourceId: "dao-chat"`、`sensitivity: "Personal"`、`collectionMode: "on_demand"` 提交授权。写入当前 `expectedConsentVersion` 与新幂等键。聊天用途为 `chat-reply`，要求 `allowRead`、`allowUpload` 和 `allowCharacterUse`。如需限定数据范围，可设置 `dataScope: ["chat-message"]`。可选的 `shadow-analysis` 用途同时要求 `allowAnalysis` 与 `allowPsychologicalInference`。服务端通过环境变量 `DEEPSEEK_API_KEY` 配置模型，收到请求前先检查授权。 [DeepSeek 流式接口](https://api-docs.deepseek.com/api/create-chat-completion/)

| 操作 | 使用方式 |
|---|---|
| `POST /api/dao/chat/reply` | 提交 `{"turnType":"message","message":"你好","expectedConsentVersion":1}`，用 `fetch` 读取 SSE。以 `reply_started` 的 `turnId` 和 `mode` 初始化。收到 `safety_replaced` 时，用 `replacement` 覆盖当前显示内容。提交 `{"turnType":"session_end","expectedConsentVersion":1}` 结束本轮会话并触发获准的 Shadow 窗口。 |
| `POST /api/dao/psychology/analyze` | 提交当前授权版本，可选 `fromSequence` 与 `throughSequence`。返回 202 与 Shadow 任务标识。 |
| `GET /api/dao/psychology/hypotheses` | 按 `limit` 与 `cursor` 浏览授权范围内仍有效的候选。实时更新走运行时流的 `shadow_psychology`。 |
| `POST /api/dao/governance/forget` | 提交 `action` 和当前授权版本，返回 202 及处理结果。同键重试返回原处理结果。 |

治理动作可以独立使用。 `revoke_future_collection` 按 `sourceId`、`category`、`sensitivity` 阻止未来采集并保留授权范围内的历史读取。 `delete_collected_data` 接收 `target: { kind, entityId }`，沿溯源链删除派生内容。 `correct_inference` 提交 `target` 与 `correction`，保留来源并淘汰旧推断及其派生项。 `prohibit_character_use` 给 `target` 和其后代设置角色使用限制，继续允许所有者按原授权查看。

可用 `POST /api/dao/data/records` 的 `type: "memory-note"` 保存手动记忆证据。 `data` 包含 `title`、`subject`、`slotKey`、`timeScope` 和 `value`。来源同时需要读取、上传、分析和长期记忆授权，并涵盖该数据类型。冲突时，两组候选均暂停召回。用户核实后可提交 `data.confirm: true`，让新记录取代冲突版本。记录和记忆派生在同一事务完成。用返回的 `recordId` 查询溯源树可取得记忆标识。

## M4 用户画像与角色隔离联调

以同一 Bearer 令牌调用 `GET /api/dao/user-profile`，或读取 `GET /api/dao/state/snapshot` 的 `userProfile`。两者使用同一服务端画像版本。空层和证据不足的条目返回 `status: "unknown"`、`confidence: "unknown"` 和本层有效期。空层无证据引用，证据不足的条目可保留授权引用供纠正或拒绝。过期条目隐藏摘要与证据引用。

| 层 | 当前用途 | 最长有效期 |
|---|---|---|
| U0 | 用户提供的事实 | 180 天 |
| U1 | 短期情境和状态候选 | 2 天 |
| U2 | 用户表达的偏好 | 90 天 |
| U3 | 反复出现的情境候选 | 30 天 |
| U4 | 用户明确提供的长期取向 | 365 天 |

在数据源的授权用途中加入 `user-understanding` 后，可以用 `POST /api/dao/data/records` 提交 `type: "profile-note"`，`data` 包含 `layer` 和 `title`。仍需当前授权版本以及来源的读取和上传权限。Shadow 的 U1/U3 候选要求所有证据来源均允许以上用途和心理推断，且至少有两条不同的直接陈述互相印证。相互矛盾、仅有转述或信息不足时保留未知。候选有效期受原假设有效期约束。

向 `POST /api/dao/user-profile/{itemId}/review` 提交 `action: "confirm" | "correct" | "reject"`、最新的 `expectedConsentVersion` 和新的幂等键。纠正须提供 `correction`。未知条目可提供明确纠正或拒绝。纠正或拒绝时用返回的 `item` 替换旧条目，并按 `invalidated` 移除失效的假设、画像和建议上下文。可在保留证据的溯源图中查看 R16 `invalidated` 记录及其请求 ID。若原条目变更或超时，刷新画像再继续。

Advisory 需要来源另行授予 `role-advisory` 用途及角色使用权限。Strategy Layer 只消费 `UserProvided` 来源下 `Public` 或 `Personal` 的已审核 U2 表达偏好，将允许的短语映射为简洁或分步骤提示。用户当前明确要求的格式优先。失效的提示会中止在途回复，依赖旧提示的回复重放返回 404。角色人格、关系与情绪由各自的状态投影维护，角色自有观察可以在快照和溯源中检查。

## M5 Replay、实验与 Obsidian 联调

| 操作 | 使用方式 |
|---|---|
| `POST /api/dao/replay/run` | 提交 `mode: "state" \| "appraisal" \| "e2e"` 和当前 `expectedConsentVersion`。可选 `throughSequence`、`projectionVersion: "1.0.0"`、`baselineRunId`。 |
| `POST /api/dao/experiments/snapshot` | 使用生产令牌，提交 `target: {env: "exp", characterId, sessionId}` 和当前授权版本，可选 `throughSequence`。目标是同一所有者的空白实验作用域。 |
| `POST /api/dao/experiments/{expId}/promote` | 使用来源生产令牌，提交 `approvalId`、`evaluationRunId`、`expectedStateVersion` 和 `expectedConsentVersion`。 |
| `GET /api/dao/export/obsidian` | 默认返回脱敏 Markdown 分区。明确指定 `includeSensitiveRaw=true` 可加入当前仍授权的高敏原始记录。 |

`state` 校验选定前缀内每次提交的规范投影哈希。 `appraisal` 对已录制的 C 轨结构化输入运行同一后处理，返回结果指纹和可选基线差异。缺少已授权的模型记录时返回 `inconclusive`。 `e2e` 返回治理筛选后的快照对照，及独立的 `evaluation.userUnderstanding`、`evaluation.characterGrowth` 和 `evaluation.longTermSystem`。无样本的指标返回 `"unknown"`。同一作用域的已完成同模式报告可作基线。托管实验也可选择其来源生产作用域的基线。所有模式使用录制材料和本地模拟结果，响应的 `realSideEffects` 和 `resurrectedEntities` 均为 0。

托管实验的过滤清单、投影指纹和评估保存在独立 `dao-exp.sqlite`。实验回放只读访问冻结事件前缀，按当前生产权限重新核验。实验库中没有生产原文或生产授权的副本，普通数据写入会返回 403。实验令牌匹配快照的目标角色和会话，回放提交快照承接的授权版本。生产撤权、删除或快照依赖变化后，旧实验回放、导出和晋升会返回 409，需要新建实验。

人工审批使用独立于会话密钥的服务端 `DAO_PROMOTION_SECRET`。操作者核对同一快照的完整 E2E 结果、当前生产状态版本和授权版本后，可在持有密钥的本机签发短期审批。

```powershell
node src/dao-v31/promotionApproval.ts <characterId> <sessionId> <expId> <evaluationRunId> <stateVersion> <consentVersion> 300
```

命令使用 `DAO_OWNER_ID`。返回值是本次审批的 `approvalId`，仅在晋升请求中使用。成功晋升登记获批的回放评估配置，后续生产回放使用该配置。生产角色状态、画像、记忆和原始记录保持原样。

Obsidian 响应的 `sections` 固定为 `00-Inbox`、`01-Raw`、`02-Observation`、`03-Cognitive`、`04-Memory`、`05-Character`、`06-Experiment`。客户端可按分区名和服务器给出的 `filename` 保存 Markdown。默认排除高敏数据及其派生项。遗忘、撤权与有效期约束同时适用于默认和显式高敏导出。托管实验只导出可用的过滤清单摘要。

## 鉴权与通用行为

- 每个操作携带 `Authorization: Bearer <token>`、`X-Dao-Env: prod|exp`、`X-Dao-Character-Id`、`X-Dao-Session-Id`。服务端验签后从身份声明解析 `ownerId`，并验证三项请求作用域。开发环境使用服务端签发的会话令牌。客户端提交的身份字段不得改变授权主体。
- 所有写操作携带 `Idempotency-Key`。服务端按完整作用域、操作、资源路径和键约束请求重放。同键同请求返回原结果或已受理的状态，同键异请求返回 `409 IDEMPOTENCY_CONFLICT`。重新发出具备副作用的请求前应沿用原键。对话 SSE 重试使用同一键并重用已保存审核结果和轮次标识。
- 所有 JSON 成功响应含 `{ ok: true, data, meta }`，错误响应含 `{ ok: false, error, meta }`。`meta` 包含 `requestId`、RFC 3339 的 `serverTime`、`consentVersion`、`projectionVersion`。鉴权失败时 `consentVersion` 返回 `0` 作为未解析值。错误详情限调用方有权看到的字段。
- 带并发控制的写入提交 `expectedConsentVersion`，过期返回 `409 CONSENT_VERSION_MISMATCH`。列表游标为不透明字符串，绑定作用域和过滤条件。开放式 JSON 数据字段仍按具体记录类型或任务类型做服务端校验。
- `GET /api/dao/health` 也要求鉴权。其 `sqlite` 报告当前范围的 WAL、外键、FTS5、忙等待和迁移版本。

## 双通道 SSE

`GET /api/dao/stream` 推送运行进度，`POST /api/dao/chat/reply` 推送单轮回复。两个通道都使用 `text/event-stream`、`Cache-Control: no-cache, no-transform` 和 `X-Accel-Buffering: no`。Web Console 使用能附请求头的 `fetch` 流读取。每条业务帧的 `event` 是事件名，`data` 是 JSON 对象，包含 `scope`、`meta` 和该帧对应的 `data`。HTTP 失败在开始流前返回错误信封。开始流后发送 `error` 帧并按事件定义结束本次流。注释心跳可由客户端忽略。

| 通道 | 事件 |
|---|---|
| 运行时 | `track_update`（A/B1/B2/C/D）、`system_event`、`commit_record`、`task_status`、`shadow_psychology`、`consent_revoked`、`stream_reset`、`error` |
| 对话 | `reply_started`、`reply_delta`、`safety_replaced`、`reply_done`、`error` |

- 运行时事件附有供同一作用域断线续订的流 ID。客户端以 `Last-Event-ID` 恢复，服务端按当前授权筛选可补发内容。游标不可用时推送 `stream_reset`，客户端刷新快照与仍可读取的事件。流 ID 与持久事件 `sequence` 语义独立。
- M1 的运行时流初次连接发送 `: connected\n\n`，随后每 25 秒发送 `: ping\n\n`，即使期间没有业务事件。注释帧不更新游标。初次订阅从当前出站位置接收新增事件，客户端可先连接，再读快照和历史事件并按序合并。令牌到期会收到 `UNAUTHENTICATED` 错误帧，续签后用最近的业务事件 ID 重连。
- 对话的用户消息提交 `turnType: message`。显式结束提交 `turnType: session_end`，触发授权范围内的 Shadow 批处理。流式回复先发 `reply_started`，随后发已审核的 `reply_delta` 帧。高风险用 Strict，常规用 Buffered，Fast 用于低风险的简单请求。Buffered 保留重叠上下文，按句末标点、最多 100 字或 1500 ms 触发审核。
- 发出 `safety_replaced` 后，客户端用 `replacement` 替换该轮的可见回复，后续只接收原因是 `safety_replaced` 的 `reply_done` 或终止错误。已发送的网络内容无法撤回，因此未经审核的片段不得发送。

腾讯云部署可对运行时流使用独立 Nginx 路径。下例关闭缓存及缓冲，并允许心跳间隔内的空闲时间。上游 Express 响应始终携带 `X-Accel-Buffering: no`。 [Nginx HTTP 代理文档](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

```nginx
location = /api/dao/stream {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 75s;
    gzip off;
}
```

## 领域与持久化约定

| 范围 | 契约约束 |
|---|---|
| 事件、提交与回放 | `SystemEvent` 独立记录发生时间、接收时间和提交序列；`CommitRecord` 记录四类写入、结果与状态哈希。事件和投影版本构成提交幂等约束，每 100 条事件写检查点。State Replay 使用固定事件顺序，随机项使用事件 ID 与投影版本确定的种子。Appraisal 使用录制模型输出，E2E 使用快照与对照，三个模式都 Mock 副作用并重新应用撤销和硬遗忘。 |
| 授权 | 授权以作用域、数据源、类别、敏感度、采集模式及适用设备来限定。类别与敏感度是独立字段。读取是其余五维的前提，心理推断还依赖分析。长期记忆另经治理审批，角色使用只接收筛选摘要。派发前、外部调用前和写事务内核对版本与用途。 |
| 溯源与遗忘 | 独立 `ProvenanceRecord` 用上游实体引用串联来源、处理主体、版本、派生、消费与失效。四种治理动作各用独立判别值，删除沿依赖图传播，墓碑保留最小标识和必要审计字段。 |
| 角色与画像 | 快照分别返回 `userProfile`、`characterPersonality`、`relationshipState`、`characterEmotion`，另有调节状态、情绪溯源和轨道指标。心理分析默认 Shadow，候选附证据、替代解释、置信度或未知，以及有效期限。只有授权、证据通过的受限摘要可以进入角色上下文。 |
| 任务与账本 | 客户端请求意图和数据，服务端签发 `MikaTaskContract` 并裁决路由、风险、动作及数据范围。依次优先官方 API、Android 原生接口和 Mika 沙箱。Critical 任务一律拦截。遇 `UNKNOWN_RESULT` 先核验副作用再决定重试。单独的核验与验收主体写入 `AgentAccountabilityLedger`。 |
| 实验与导出 | 实验用独立存储及只读授权快照。提升需人工审批与独立评估，发布对象为获批配置。备份校验覆盖完整原始快照与作用域元数据，保留当前撤销与删除约束，写入失败则整笔回滚。Obsidian 导出含七个固定分区，默认排除高敏原始记录。 |

Node 22 的 SQLite 权威存储通过 `DaoPersistencePort` 屏蔽具体驱动。数据库启用 WAL、外键和 5000 ms 忙等待，写事务采用 `BEGIN IMMEDIATE`。生产与实验使用分别持久化的 SQLite 文件，仓储操作再绑定完整作用域。事件、投影、业务记录和 Outbox 同事务提交，模型及工具处理在事务之外执行。

M1 的备份限于调用者的完整作用域，包含事件与提交、可见数据与溯源、当前授权审计和删除墓碑。单份可移植备份最多 7 MiB。恢复前验证 SHA-256、事件重放哈希、作用域和当前授权，并保留已有删除栅栏。当前历史与备份前缀一致时可续接后续事件。仅初始化授权的全新作用域可以在重新授权后恢复数据，恢复作为新治理事件入账，源历史保留在备份文件中。恢复将历史授权记录作为审计资料，当前生效授权由服务端保留。

包含 M2a 角色或时钟提交的归档，恢复时要求目标库拥有匹配的提交前缀。依赖历史顺序的情绪与时钟通过原事件重放恢复。

## 协作与里程碑发布

- Codex 维护 `server.ts`、`src/dao-v31/`、`src/contracts/dao-v31/` 和 `docs/`。前端维护 `src/components/dao/`、`src/services/dao*` 和 `src/App.tsx`。合并时使用 Codex 冻结的共享契约及配套 OpenAPI 和 JSON Schema。
- 把授权备份放在仓库外，或写入已忽略的 `.dao-backups/`。保存单个备份时使用 `dao-backup-<日期>.json`。环境变量模板 `.env.example` 只填写变量名及非敏感示例，实际 `DAO_SESSION_SECRET` 通过本地环境或主机密钥配置注入。
- 推送前核对待提交路径，检查受忽略规则覆盖的文件是否已被 Git 跟踪，再检查暂存内容是否含实际密钥。Git 已跟踪的文件会绕过忽略规则，发现本地数据库、测试库、备份或密钥时应先从待发布内容移除。

```sh
git check-ignore --no-index -- .env .env.production local.sqlite local.sqlite-wal test.db test.db-shm .dao-backups/export.json dao-backup-example.json
git ls-files -ci --exclude-standard
git diff --cached --name-only
git grep --cached -l -E 'DAO_SESSION_SECRET[[:space:]]*=[[:space:]]*[[:xdigit:]]{64}|DEEPSEEK_API_KEY[[:space:]]*=[[:space:]]*sk-' -- .
```

每个里程碑先跑本阶段验收门禁、`npm test` 和 `npm run lint`。通过后提交代码与验收报告，同步到 GitHub，再用 `v3.1-m1`、`v3.1-m2a` 等标签标记已核验的提交。发布后核对远端标签指向。需要复现旧版本时，从对应标签建立本地分支。
