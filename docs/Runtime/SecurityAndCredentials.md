# Security、Secret 与 Credential 边界

## 分层

安全相关能力分三处：

```text
@rpa/shared/security
  -> 通用 auth/capability/credential/redaction/secret primitives

@rpa/harness service/security
  -> Agent HTTP endpoint authz policy

@rpa/executor DSL credential boundary
  -> Step 真正执行前解析 CredentialRef
```

## SecretRef 与 CredentialRef

两个概念有关但不同。

### SecretRef

配置层 secret ref 支持：

```text
env:<NAME>
file:<PATH>
```

`SecretRefResolver` 返回：

```text
ref/refString
kind
value
digest
source description
```

### CredentialRef

Automation/Step 参数内部可以携带：

```ts
{
  id
  kind: credential | api-key | token | secret | password | cookie
  provider?
  hint?
}
```

它描述“需要什么凭据”，不是凭据值本身。

## Secret file safety

File Secret 默认相对于 trusted `baseDir` 解析，并检查：

- lexical path 不逃逸；
- realpath 后仍不逃逸，防 symlink escape；
- 必须是 regular file；
- 文件大小不超过上限（默认 16 KiB）；
- 可选要求 POSIX private mode；
- 空 secret 拒绝；
- 只去掉一个 terminal newline。

错误有明确 code：

```text
ERR_SECRET_ENV_NOT_SET
ERR_SECRET_FILE_NOT_FOUND
ERR_SECRET_FILE_NOT_REGULAR
ERR_SECRET_FILE_TOO_LARGE
ERR_SECRET_FILE_PERMISSIVE_MODE
ERR_SECRET_FILE_ESCAPE
ERR_SECRET_UNRESOLVABLE
```

## Credential resolution 时机

核心原则：

```text
artifact / DSL / Step stores CredentialRef
            |
            v
final Step execution boundary
            |
            v
resolve secret value
            |
            v
execute browser action
```

`createCredentialResolvingStepExecutor` 在真正执行 Step 前递归解析 args 中 CredentialRef。

因此：

- Save/Library/Chat 不需要看到 secret；
- frozen Program 可以冻结 ref，而不是冻结密码；
- secret rotation 可影响下一次实际 execution；
- resolution failure 返回 Step failure，不执行半个 effect。

## Credential failure

无法解析时返回：

```text
stepId
ok: false
error.code
error.message
error.details = {stepId, stepName}
```

默认 code：`ERR_SECURITY_CREDENTIAL_UNRESOLVABLE`。

错误 details 不回传实际 secret。

## RedactionPolicy

Platform redaction 是结构化递归裁剪，不是简单 regex。

### 敏感 key

默认识别包括：

```text
apiKey
password/passwd/pwd
secret
accessToken/refreshToken/token
authorization/auth
cookie/session/sid
privateKey/certificate
otp
csrf
credential(s)
signature
```

同时支持用户注册实际 secret value，按最长值优先替换。

### URL

URL 中：

- username/password mask；
- 敏感 query key mask；
- query/fragment 中已注册 secret mask。

### Bounded output

Redaction 还限制：

```text
maxDepth
maxStringLength
maxArrayItems
maxObjectKeys
```

超过边界显示 `[max-depth]` / `[truncated]`，避免日志/HTTP error 因巨大对象失控。

## Agent HTTP auth

Harness Agent service 可配置 `AgentServiceSecurity`：

```text
BearerAuthenticator
RedactionPolicy
endpoint -> Capability mapping
```

Endpoint capability domain：

```text
run
sessionStart
sessionList
sessionStatus
sessionReport
sessionCancel
sessionPrune
```

Auth 流程：

```text
Authorization
 -> authenticator
 -> Principal + capabilities
 -> endpoint required capability
 -> allow / 401 / 403
```

未配置 security 时当前 embedded/local service 使用 anonymous principal；这不是“所有部署都应无认证”的产品建议，只是当前本地默认。

## HTTP response redaction

当 service security 存在时，`writeJsonSafe` 在响应前通过 redaction policy。错误也走同一边界。

注意正常 AgentRunResult 的某些 direct path 使用 `writeJson`，其返回类型本身必须已经遵守 Agent result/report 的 sanitization contract；不能因为有 HTTP redaction 就允许 runtime result 含 secret。

## Product UI

普通 Product/Workbench 进一步禁止：

- API key；
- raw credential ref detail 作为用户可见 tool output；
- secret fill value；
- Authorization header；
- cookie/token。

这里必须区分 **ordinary content surface** 与 **extension-owned trusted surface**：

- `<all_urls>` content Workbench 所在宿主页面默认 potentially hostile。content surface 不允许创建、持有、显示或 transport API key/token/credential value；这里只能显示 `configured / missing` 等状态，并提供 `Open Model Settings` intent。
- API key 等 credential value 只能在 `chrome-extension://` extension-owned page/side panel 等 trusted UI surface 输入和保存。保存后任何 ordinary content projection 仍只返回 configured 状态，不回显真实值。
- page-side Workbench projection 不得依赖 open Shadow DOM 作为 privacy boundary。若显示 Chat/Script/Run/Resource workspace-private 内容，至少使用 page JS 无法遍历内部节点的 closed projection boundary；不得向 page world 暴露内部 node handle。
- 任何能触发 backend side effect/control-plane mutation 的 content UI command 都必须经过统一 trusted-user authority gate；synthetic DOM event 不能等价于用户命令。
- interaction token 只证明 HITL 请求仍然当前，不证明用户真实批准。Approval、irreversible Recovery 等高风险最终确认必须同时具备 trusted rendering 与 trusted input，优先放在 extension-owned trusted surface；宿主页面不能读取或改写用户用于授权的 effect/risk/evidence 文案。

## 关键不变量

1. Ref 与 value 分离。
2. value 尽可能晚解析。
3. file secret 不允许 path/symlink escape。
4. resolution failure 不执行 effect。
5. log/report/product 多层都做 sanitization。
6. Developer mode 也不能关闭 secret redaction。
7. auth capability 是 endpoint policy，不在 handler 内散落字符串判断。
8. hostile page 与 extension UI 的 trust boundary 显式存在；isolated world 不能被误当成 DOM confidentiality/integrity boundary。
9. trusted event provenance 与 interaction freshness 分离；两者都不能替代 trusted HITL rendering。
