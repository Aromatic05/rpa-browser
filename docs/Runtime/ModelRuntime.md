# Agent Model Runtime 与设置持久化

## 定位

`packages/agent/harness/src/agent/model/` 把 provider/model 配置解析成 Pi 可消费的 `AgentModelBinding`，并提供产品设置持久化。

模型配置不是 Session/Chat 状态；它是 process/workspace composition 共享的运行配置。

## AgentModelRuntime

核心接口：

```text
resolve(provider, model) -> AgentModelBinding | null
```

Binding：

```text
model
streamFn
thinkingLevel?
getApiKey?
```

当前内建 runtime 是 OpenAI-compatible completions transport，但 provider/model id 本身是配置值，不在 UI/backend 代码硬编码具体厂商。

## Model metadata

OpenAI-compatible binding 构造：

```text
provider
model id
baseUrl
contextWindow (default 128k)
maxTokens (default 8192)
reasoning = thinkingLevel != off
input = text
```

真实 usage/cost 仍由 provider response/adapter 报告；这里的 model metadata 不应被当作实际计费统计。

## Environment runtime

可由环境：

```text
RPA_AGENT_PROVIDER
RPA_AGENT_MODEL
RPA_AGENT_BASE_URL
RPA_AGENT_API_KEY
RPA_AGENT_THINKING_LEVEL
```

构建默认 runtime。

只有 provider/model/baseUrl 都存在才认为模型 binding 可 resolve；缺配置返回 empty runtime，而不是使用隐藏默认模型。

Thinking level 只接受：

```text
off minimal low medium high xhigh max
```

## Product Model Settings

`createAgentModelSettings()` 提供：

```text
status()
defaults()
configure(input)
runtime.resolve(...)
```

### Status

只返回：

```text
configured
credentialConfigured
provider/model/baseUrl/thinkingLevel (configured 时)
```

不会返回 API key。

### Persisted config

默认 config path：

```text
<RPA baseDir>/.rpa/runner_config.json
```

也可由 `RUNNER_CONFIG_PATH`/显式 configPath 指定。

保存使用：

```text
write temporary file
chmod 0600
rename
chmod target 0600
```

避免普通覆盖写留下半份 JSON。

### API key storage

产品首次配置时 API key 写到：

```text
<config dir>/secrets/model-api-key
```

权限 0600，config 只保存：

```text
apiKeyRef: file:<relative path>
```

后续 runtime 在真正 provider request 需要 key 时，通过 SecretRefResolver 读取；不会把 key 放入 model settings status。

## Configure validation

输入限制：

- provider/model 非空且有长度上限；
- baseUrl 必须是合法 `http:` / `https:`；
- apiKey 首次配置必须提供；
- apiKey 大小有上限；
- thinking level 使用受限枚举。

若已有可解析 credential，修改 provider/model/baseUrl 时可保留现有 key ref。

## Credential error

Provider execution 无法取得 key 时抛：

```text
MODEL_API_KEY_UNRESOLVABLE
```

产品应该引导打开 Settings，而不是把 credential failure 模糊成“模型离线”。

## Connectivity probe（`testModel`）

受信任的扩展设置页可通过 `agent.product {verb: "testModel"}` 在保存前探测当前（或草稿）OpenAI-compatible 端点连通性：

- 发送最小 `POST <baseUrl>/chat/completions` 请求（`max_tokens: 1`，遇到要求 `max_completion_tokens` 的推理模型自动重试一次）；
- 返回脱敏后的结构化结果（`ok`、`kind: authentication | endpoint | model | rate_limit | transport | provider`、`statusCode`、`message`、`latencyMs`），绝不回显 API key 或原始敏感响应体；
- 探测成功后紧接保存同一组 `(provider, model, baseUrl, keyDigest)` 会自动将 `credentialHealth` 与 `invocationHealth` 标记为 `accepted / healthy`；
- 普通网页 content surface 不暴露 `testModel` 与 `configureModel` 能力。

## Workbench Settings

Extension Settings 通过 Product command 读取/修改 model status。普通界面：

- 显示 configured state；
- API key 以 password input 输入；
- 保存后不回显 secret；
- Thinking level 由当前设置驱动，不硬编码 `off`。

## Conversation/cache identity

Model runtime 决定 provider/model binding；ConversationStore 决定同一 Chat 的 Pi model session identity。Prompt cache continuity 依赖两者都稳定：

```text
same provider/model binding
+ same native conversation/session identity
+ compatible prefix
```

模型设置变化不是通过重写旧 Chat transcript 实现。

## 关键不变量

1. 没配置时不偷偷选模型。
2. API key 与 model config 分离存储。
3. status 不泄露 secret。
4. baseUrl 只接受 HTTP(S)。
5. credential 在 provider 调用时解析。
6. Thinking level 是真实 model binding 配置。
7. model runtime identity 与 Chat conversation identity 分工明确。

## 相关文档

- `Runtime/Config.md`
- `Runtime/SecurityAndCredentials.md`
- `Runtime/Conversation.md`
- `Runtime/AgentExecution.md`
