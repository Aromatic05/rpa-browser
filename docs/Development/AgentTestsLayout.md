# 测试目录规范

## 目标

测试跟随当前 `app/ + packages/` ownership：package-local 行为尽量在 package 内验证，跨模块/runtime/product 行为集中在 `app/agent/tests` 与 `app/extension/src/**/__tests__`。

## 目录

```text
packages/<name>/src/**/*.test.ts
    package 内部单元/模块测试

app/agent/tests/
├── fixtures/
├── helpers/
├── integration/
├── e2e/
└── live/

app/extension/src/**/__tests__/
    Extension content/product/annotator 测试
```

## 语义

- package-local test：验证一个 package 内部逻辑，可使用该 package internal module；不得把跨 package orchestration 伪装成单元测试。
- `app/agent/tests/integration`：验证 package 协作、Action/runtime/workflow/snapshot/harness integration。
- `app/agent/tests/e2e`：验证真实 Chromium/Extension/Product 路径和用户可见结果。
- `app/agent/tests/fixtures`：HTML、workflow、Snapshot corpus 等稳定测试资产。
- `app/agent/tests/helpers`：只做启动、装配、清理与真实链路 helper，不承载另一套业务 runtime。
- `app/agent/tests/live`：显式 live/model eval，不进入普通 hermetic gate。

## Package 边界测试

`scripts/__tests__/package_architecture.test.mjs` 是 package DAG 的仓库级门禁，验证：

- package 名称与集合；
- 允许依赖方向与零循环；
- public facade 精确 exports；
- 禁止 production deep import / 跨 workspace relative import。

## 治理要求

- 新 regression test 必须能在修复前证明失败，在修复后证明通过。
- 不通过 hoist、全局状态或隐式 active workspace 让测试“碰巧成功”。
- package 拆分后，测试 import 也必须走 public facade；只有 package-local test 可以直接访问同 package internal module。
- E2E 必须覆盖真实业务结果，不能只断言 `ok === true`。
