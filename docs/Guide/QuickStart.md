# RPA Browser 快速上手与功能演示手册

> **适用版本**：`v0.2.0` 及以上  
> **交付形态**：支持源码运行（`pnpm start`）与免安装离线开箱包（`rpa-browser-win32-x64.zip` / `rpa-browser-linux-x64.tar.gz` / `rpa-browser-darwin-arm64.tar.gz`，内置 Node 与 Chromium，解压即可运行）。

---

## 1. 首次启动与 30 秒模型配置

启动 RPA Browser 后，扩展新标签页会在未配置模型时自动打开受信任的 **Settings（设置）** 面板：

![首次启动自动引导](./screenshots/01-first-start-settings.png)

选择常用 OpenAI 兼容服务商预设（DeepSeek / OpenAI / OpenRouter / 硅基流动 / 阿里云百炼 / Ollama / 自定义代理），填入 API Key 后点击 **测试并保存（Test & Save）**，界面会即时验证连通性并同步就绪状态：

![测试通过并即时同步状态](./screenshots/02-model-verified-synced.png)

支持在设置面板中随时热切换 **简体中文 / English**，涵盖 Workbench 侧边栏、新标签页、Annotator 标注器与 Excel 批量填表抽屉，切换时不会丢失当前脚本编辑或对话草稿：

![实时切换英文界面](./screenshots/03-live-english-ui.png)

保存完成后点击 **开始对话（Start chatting）** 即可进入工作台：

![就绪新标签页](./screenshots/04-newtab-ready.png)

---

## 2. Excel（`.xlsx`）批量填表与回执核验

在任意业务表单页打开「快速打开」（`Ctrl/Cmd + P`），即可直接选择 **Excel 批量填表（Excel Batch Fill）**：

![快速打开直接露出核心命令](./screenshots/05-quick-open-commands.png)

选择 `.xlsx` 工作簿后，系统自动识别工作表、目标网页表单、字段列映射、唯一业务编号与回执表（也支持输入自然语言指令生成 AI 筛选与映射计划）。先点击 **预览并试填一行** 确认页面值无误：

![预览试填第 1 行](./screenshots/06-excel-preview-row1.png)

核对无误后点击 **确认并逐行提交**，系统会按行填入、提交，并从页面回执表逐条核验单号（支持断点挂起恢复与防重复提交）：

![全部 3 行提交并自动核验](./screenshots/07-excel-all-verified.png)

---

## 3. AI 智能体自然语言操作网页（Agent 模式）

在侧边栏 **对话（Chat）** 中直接用自然语言下达多字段填表、自定义下拉/开关/单选/多选（兼容 Element Plus / Ant Design / Vuetify / MUI 等非原生控件）、跨页电商操作或跨页信息调研任务。智能体会基于紧凑语义快照自动生成并执行程序事务，最后以结构化 Markdown 表格汇报核验结果：

![AI 自动填单提交并输出 Markdown 核验报告](./screenshots/08-agent-markdown-completed.png)

---

## 4. 可视化标注（Annotator）、示教（Teach）与脚本（Script）

通过底部暗色标注器（Annotator）在真实网页上直接框选表单/表格等业务区域并微调层级，自动识别字段与操作按钮，沉淀为可复用的页面知识（Page Knowledge）：

![标注器框选业务区域](./screenshots/10-annotator-entity-picked.png)

![确认范围自动识别 5 个字段与按钮](./screenshots/11-annotator-confirmed.png)

配合 **示教（Teach）** 与 **脚本编辑器（Script IDE）**，可将常用操作录制或编排为可重复执行、可回滚调试的结构化自动化流程：

![教会智能体结构化流程](./screenshots/12-teach-procedure.png)

![脚本编辑器](./screenshots/13-script-editor-wrapped.png)

---

## 5. 安全隔离与数据存储目录

- **受信任凭据边界**：在普通业务网页中打开设置仅以只读方式展示当前生效模型与域名摘要，API Key 只能在受信任的扩展新标签页中输入与保存，并单独保存在私有凭据文件（`0600` 权限），不会写入普通运行配置或日志：

![普通网页只读信任边界](./screenshots/09-ordinary-page-readonly-settings.png)

- **统一应用数据目录**（离线包零污染解压目录，支持通过 `RPA_DATA_ROOT` 环境变量覆盖）：
  - **Windows**：`%LOCALAPPDATA%\RPABrowser`
  - **macOS**：`~/Library/Application Support/RPABrowser`
  - **Linux**：`~/.local/share/rpa-browser`
