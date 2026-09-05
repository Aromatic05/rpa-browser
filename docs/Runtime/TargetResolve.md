# Target Resolve

## 定位

当前目标解析不是“从旧 snapshot cache 猜一个 selector”。浏览器原子动作最终必须落到 **Snapshot V2 canonical node + canonical locator**，并在执行前重新验证 live identity。

目标相关能力分为两层：

1. **Step resolve hint**：Recording/DSL 可以保存 `StepResolve`，给 step 提供 node/selector/semantic 线索。
2. **Canonical execution resolve**：真实 click/fill/select/hover 等动作把候选映射到当前 Snapshot V2 node/control/locator，再执行 Playwright Locator。

两层不能混为“持久化 selector 就是执行 authority”。

## Step target 输入

常见原子动作接受：

```text
nodeId?
selector?
resolveId?
```

`resolveId` 只存在于可持久化 Step args；运行前由 `injectStepResolve` 从 sidecar 注入 runtime-only `step.resolve`，同时移除 `resolveId`。

支持 `resolveId` 的 Step 当前包括：

```text
browser.take_screenshot
browser.click
browser.fill
browser.type
browser.select_option
browser.hover
browser.scroll
browser.press_key
browser.drag_and_drop
```

`resolve` 与 `resolveId` 同时存在是 `ERR_BAD_ARGS`；缺失/空的 sidecar 也必须失败。

## StepResolve

```ts
{
  hint?: {
    entity?: {...}
    target?: {...}
    locator?: {...}
    raw?: {...}
    capture?: {...}
  },
  policy?: {...}
}
```

`ResolveHint` 是录制/authoring 证据，不是一个永远可信的 selector contract。当前原子 executor 主要从：

- `args.nodeId`
- `args.selector`
- `resolve.hint.target.nodeId`
- `resolve.hint.locator.direct.query`

取得执行候选。

`ResolvePolicy` 仍保存在 recording/enrichment 结构中，用于生成/描述 resolve 候选；不要假设所有 policy 字段都会在每个原子 executor 中直接参与 live selector 选择。

## Canonical execution

`@rpa/snapshot/control` 的 `resolveAtomicActionTarget` 是 click/fill/type/hover/press-key 等原子动作的 canonical target boundary：

```text
nodeId / selector
  -> capture current ControlSnapshot
  -> selector 映射到 canonical node（若提供 selector）
  -> nodeId/selector 一致性检查
  -> required capability 检查
  -> 唯一 owning control
  -> actionNodeId
  -> 唯一 canonical locator
  -> live locator identity validation
  -> Playwright Locator action
```

因此：

- selector 不是绕过 Snapshot 的直通 Playwright selector。
- selector 必须先映射到唯一 canonical node。
- nodeId 与 selector 同时提供时必须指向同一 canonical node，否则 `ERR_AMBIGUOUS`。
- executable control 必须具有所需 capability。
- action node 必须有且只有一个 canonical locator。

## Canonical locator

Locator index 归 `@rpa/snapshot/locator`。

`resolveExecutableLocator` 会检查：

1. locator 是否属于当前 `pageEpoch/captureRevision`；
2. canonical target anchor 是否仍能在 fresh observation 中精确 remap；
3. frame/shadow scope host locator 是否仍唯一；
4. selector 是否恰好命中一个 live node；
5. fingerprint 是否仍与 canonical identity 一致。

失败状态区分：

```text
unresolved
ambiguous
stale
```

executor 再映射为对应业务错误，例如 `ERR_UNRESOLVED / ERR_AMBIGUOUS / ERR_STALE`。

## Selector 与 nodeId

### selector

selector 是输入 convenience，不是持久 identity。执行时先 capture/match 为 canonical node，再使用 Snapshot 生成的 canonical locator。

### nodeId

nodeId 是某个 observation identity 下的 canonical node。若当前 capture 已不存在该 node，必须返回 stale，不根据文本/位置偷偷选择另一个相似节点。

## Entity / semantic target

业务 DSL/Entity Rules 的 `businessTag/fieldKey/actionIntent/primaryKey` 先由 semantic/session query 解析为 canonical node/control target，再进入相同的 Step/atomic execution boundary。

业务层不能直接构造 Playwright Locator。

## Recording resolve

Recording 会保存：

```text
steps.yaml            # core Step，不含 runtime resolve
step_resolve.yaml     # resolveId -> StepResolve sidecar
```

Replay 加载 sidecar/enrichment 后把 resolve 注入对应 Step。Resolve hint 可以帮助重新建立 target，但最后的实际动作仍必须通过当前页面 canonical Snapshot/locator 验证。

## 错误原则

- 无精确 target：`ERR_UNRESOLVED` / `ERR_BAD_ARGS`
- 多 target/control/locator：`ERR_AMBIGUOUS`
- canonical identity 已变化：`ERR_STALE`
- 不允许“选第一项”作为歧义 fallback
- 不允许 nodeId stale 后用 fuzzy selector 静默绑定 replacement node

## 关键实现

- `packages/executor/src/runner/step_resolve.ts`
- `packages/executor/src/runner/steps/resolve_utils.ts`
- `packages/executor/src/runner/steps/executors/`
- `packages/snapshot/src/components/control/action/target.ts`
- `packages/snapshot/src/indexes/locator/execute.ts`
