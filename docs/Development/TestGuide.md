# 测试指南

## 默认门禁

```bash
pnpm test
```

默认 gate 顺序固定为：

```text
repo-contract
-> typecheck
-> lint
-> agent-ci
-> extension
-> product-gui
-> dev-cdp
```

其中 repo-contract 同时验证 package DAG、精准 public exports 与禁止 deep import。

## 常用入口

```bash
pnpm test:repo-contract
pnpm typecheck
pnpm lint
pnpm test:agent:snapshot
pnpm test:agent:entity-rules
pnpm test:extension
pnpm test:product:gui
pnpm test:dev-cdp
pnpm test:agent:headed
```

## 测试层级

- package-local：单 package 行为与小模块状态机。
- integration：`app/agent/tests/integration/`，验证多个 package 的真实协作。
- Extension：`app/extension/src/**/__tests__/` 及 build/import boundary。
- product GUI：`app/agent/tests/e2e/product_gui/`，真实 Chromium + Workbench。
- E2E：`app/agent/tests/e2e/`，真实 browser/session/workflow/action 产品路径。

## Snapshot / Entity Rules

- fixed observation corpus：`app/agent/tests/fixtures/observation-v2/`
- Form/Table corpus：`app/agent/tests/fixtures/form-v2/`
- Snapshot integration：`app/agent/tests/integration/snapshot/`
- Entity Rules integration：`app/agent/tests/integration/entity_rules/`
- performance baselines：`docs/Development/baselines/`

## 回归测试原则

1. 先证明 regression test 在问题存在时失败。
2. 修复后跑最小相关测试。
3. 再跑受影响 package typecheck / integration。
4. package/runtime ownership 变化必须跑真实 E2E，防止 pnpm hoist 掩盖缺失 runtime dependency。
5. 合并前跑 `pnpm test`。

本轮 package 化曾实际发现 `@axe-core/playwright` 被错误声明在 app 而非 runtime owner；typecheck 因 monorepo hoist 没暴露，Product GUI 才失败。因此“包能编译”不能替代真实 runtime 测试。
