# Annotator / Page Knowledge 编辑器

## 定位

Annotator 是 Page Knowledge / Entity Rules 的可视化 authoring surface，横跨：

```text
app/extension/src/annotator/        Vue Canvas / local editor state
app/extension/src/content/annotator_session_controller.ts
@rpa/shared/annotator contracts
@rpa/authoring/annotator controller/materialize
packages/agent/executor/src/snapshot/annotator/ projection/picking substrate
workflow entity_rules persistence
```

它不是“点一下 DOM 生成 selector”。目标是把用户选择映射为 canonical Snapshot target，再生成/编辑业务 Entity Rules。

## 三层对象

```text
Canonical page fact
    ↓
Annotator target / projection
    ↓
CanvasDraft
    ↓ check/materialize
Entity Rules artifact
```

CanvasDraft 是编辑中间态；最终 source of truth 仍是 workflow `page.yaml/match.yaml/annotation.yaml`。

## Session owner

Content `AnnotatorSessionController` 明确区分：

```text
editor
rule-preview
checkpoint-preview
```

对应 interaction mode：

```text
edit
inspect
passthrough
```

只有一个 active owner。每次 open/close 增加 generation；迟到的旧 async open reply 如果 generation/owner 已变化，直接丢弃，不能复活已关闭 Annotator。

### Editor

完整 Page Knowledge 编辑，进入 Workbench authoring reservation。

### Rule preview

只检查/高亮已有 rule，不进入编辑 ownership。

### Checkpoint preview

用于 Teach/checkpoint UI 预览关联 Entity，页面 pointer 保持 passthrough。

Owner-scoped close 不能关闭另一个 owner 的当前 session。

## Annotator state

前端 `AnnotatorState`：

```text
mode: idle | loading | editing | checking | saving
canvasDraft
currentEntityId/currentAnnotationId
dirty
stale
artifactRevision
pageIdentity
profileName
availableProfiles/suggestedProfileName
undo/redo history
visualBindings
latestCheck
error
```

### Open

```text
idle
 -> loading
 -> backend open projection
 -> editing
```

成功后保存真实 `artifactRevision` 与 page identity；open 失败回 idle。

### Edit

任何 draft mutation：

- push previous draft into undo history；
- `dirty=true`；
- clear latestCheck；
- 保持 artifact revision 不变直到 save 成功。

### Undo/Redo

历史保存完整 CanvasDraft snapshot，不直接修改已持久 artifact。

## Protocol

Canvas client 始终携带：

```text
annotatorProtocol: 'canvas-v1'
```

主要 Action：

```text
entity_rules.annotator.open
entity_rules.annotator.pick
entity_rules.annotator.recognize
entity_rules.annotator.visualize
entity_rules.annotator.check
entity_rules.annotator.save
```

Server 不根据 payload 字段猜协议版本。

## Open

Open 根据当前 workspace/tab/url/profile：

- 获取/刷新 PageSession；
- 构造 canonical Annotator projection；
- 读取已有 Entity Rules artifact；
- materialize 为 CanvasDraft；
- 返回可视 target ref；
- 返回当前 artifact revision。

如果 profile 不存在，可以提供 available/suggested profile；不能在 open 阶段偷偷写文件。

## Pick

页面 pick 首先在前端捕获视觉 fingerprint/purpose，然后后端基于 canonical Snapshot 解析候选。

Pick result 应保留：

- region/group/node level；
- proposed persistent target；
- entity/component context；
- ambiguity/candidate evidence。

不是直接保存 event.target CSS selector。

## Recognize

Recognize 用当前 Canvas entity scope 请求后端补全字段/动作/列等候选。

前端要求先有明确 entity scope；recognize 后仍只是 draft，并把识别结果标成 inferred/confirmed 等来源，用户可以修改。

## Draft operations

Canvas draft 可编辑：

- entity scope/businessTag/entityKey；
- field/action；
- table column；
- primary key；
- row action；
- pagination；
- disposition；
- effect semantics；
- persistent target replacement。

编辑操作通过 immutable-ish clone/update helper 完成，保持 undo history 可预测。

## Materialize

`packages/agent/authoring/src/annotator/materialize.ts` 把 Canvas semantic input 绑定到 canonical projection：

```text
entity target
 -> region/node rule + businessTag/entityKey
form field
 -> within form root + fieldKey
form action
 -> within form root + actionIntent
table column
 -> column schema
table primary key
 -> primaryKey binding
table action
 -> repeatable row-action rule
```

它依赖 canonical component/node evidence，不重新运行独立 DOM selector engine。

## Check

`check` 在不写盘的情况下执行当前 draft：

- compile QueryPlan；
- 在当前 PageSession 上匹配；
- 按 annotation 给出 unique/missing/ambiguous 等结果；
- 判断当前页面/selection 是否 stale。

若某 annotation 非 unique，UI 可以进入 reselect flow。

## Save

Save payload：

```text
canvasDraft
profileName
expectedRevision = state.artifactRevision
```

后端：

```text
validate draft
 -> compile Entity Rules
 -> workflow mutation lock
 -> compare artifact revision
 -> save
 -> return new artifactRevision
```

冲突返回 `ERR_CONFLICT`，前端提示重新打开/合并，不能自动覆盖。

成功后：

- dirty=false；
- artifactRevision 更新；
- undo/redo 清空；
- session draft best-effort 清理。

## Session draft

未保存 CanvasDraft 可存 `chrome.storage.session`，key：

```text
rpa.entity_rules.annotator.draft:
| workspaceName
| tabName
| page URL
| profileName
```

Restore 必须同时匹配 workspace/tab/url，不能把旧页面草稿套到另一个页面。

Session draft persistence 是 best-effort：storage failure 不能把已经成功的 artifact save 改成失败。

## Geometry / overlay

Annotator 独立维护：

- viewport tracker；
- live geometry；
- annotation box；
- label layout；
- four-corner/marker hit testing；
- Pick overlay；
- floating panel。

Visual geometry 只是编辑显示，不成为持久 selector source of truth。

## Workbench interaction

进入 Annotate 时：

1. backend 先取得 canonical `WorkspaceActivity(kind=annotate)`；
2. Workbench 自动 collapse，释放页面空间；
3. Annotator editor owner 打开；
4. “关闭画布”只结束 view session，保留 Annotate Activity 与草稿，并自动恢复 Workbench；
5. 用户可从 Workbench `Reopen Annotator` 重新打开同一 Activity；
6. save/discard/`Close Activity` 才结束 Activity，随后恢复原 document/focus。

失败 open 要释放 Activity，不能留下假的 annotating state。Canvas visibility 不是 Activity ownership 的 source of truth。

## 关键不变量

1. CanvasDraft != persisted Entity Rules。
2. save 使用 artifact revision CAS。
3. visual pick 最终必须映射到 canonical target。
4. owner/generation 防止迟到异步结果复活旧 session。
5. preview 与 edit ownership 分离。
6. session draft 只按同一 page identity 恢复。
7. geometry/DOM marker 不是持久业务 selector。
8. storage cleanup failure 不逆转成功 save。

## 测试入口

```text
app/extension/src/annotator/__tests__/
app/extension/src/content/__tests__/annotator_session_controller.test.ts
packages/agent/workbench/src/resource/*.test.ts
app/agent/tests/integration/...entity_rules...
```
