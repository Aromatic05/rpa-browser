# 测试治理规范

## 基本原则

测试验证真实行为、失败边界与 ownership，不为历史实现保留 fallback，也不使用“测试专用成功路径”替代产品路径。

## Unit / Integration / E2E

1. package-local test：单 package 内逻辑，快速、稳定。
2. integration：验证 package 协作、协议拼装和真实 runtime component。
3. E2E：验证真实 Chromium/Extension/Agent/Product 链路及用户可见结果。

能下沉为 package-local/integration 的测试不要放 E2E；必须跨真实 browser/product surface 验证的问题也不能用 mock 代替。

## E2E 准入

- 必须定义输入、用户动作、关键状态变化与失败判定。
- 不接受只断言 `ok=true` 或“没有抛异常”。
- tab 生命周期必须通过真实 Step/Action/runtime，而不是直接操作测试内部 registry。
- workflow/save/load 必须验证真实落盘与重新加载。
- Product GUI 必须验证真实 Workbench DOM/state，而不是直接调用 model 函数冒充 UI。

## E2E spec 语法纪律

`app/agent/tests/e2e/**/*.spec.ts` 正文：

1. 禁止用 `if` 分叉测试语义。
2. 禁止 `try/catch/finally` 掩盖 cleanup / failure。
3. 禁止条件表达式改变验收路径。
4. 禁止固定 sleep 作为同步机制。
5. 禁止 headed/headless 使用不同业务逻辑。
6. 禁止读取 `process.env` 改变 spec 的验收语义。

环境/启动差异应在 harness 层解决，spec 本身保持同一条业务路径。

## 多 Tab

- create/switch/close 走 canonical browser Step。
- `tab.list` 只用于只读断言。
- 录制与回放必须验证 tabName 映射、active tab、被动 popup/tab 生命周期。

## Workflow

- 多 workspace 测试必须显式携带 identity，不依赖 active-workspace fallback。
- 同名 recording/procedure 在不同 workflow 中必须保持隔离。
- 保存后验证 canonical artifact 文件，不接受仅内存状态成功。
- load/replay 后验证业务页面状态。

## Package 化回归

- package production dependency 必须由实际 owner manifest 声明。
- package 测试通过不能替代最终 app/runtime test；workspace hoist 可能掩盖缺失 dependency。
- package export 变化必须跑 `pnpm test:repo-contract`。
- package move 后至少跑 owner package typecheck、直接 consumer integration 和一条真实 runtime/E2E 路径。

## 禁止事项

- 禁止为了旧测试新增 compatibility branch。
- 禁止 flaky test 通过无限 retry/延长 timeout“修复”。
- 禁止使用 fake Page/Workspace 证明真实 browser lifecycle。
- 禁止让测试直接 deep import 另一个 package 的 production internal API 来绕过 public contract（package-local test 除外，只能访问本 package internal）。
