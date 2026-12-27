<p align="center">
  <img src="docs/assets/dsh-memory-logo.png" alt="re-dsh-memory logo" width="180" />
</p>

<h1 align="center">re-dsh-memory</h1>

<p align="center">
  融合 Claude Code 的 Auto Memory 与 Codex 的 Session 记忆整理，为 DeepSeek Harness 提供简单、透明、上下文友好的长期记忆。
</p>

<p align="center">
  中文 · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="MITNC-1.0 license" /></a>
  <img src="https://badgen.net/badge/format/DSH%20bundle/8257D0" alt="DSH bundle" />
</p>

<div align="center">

[设计灵感](#设计灵感claude-code--codex) · [核心能力](#核心能力) · [安装](#安装) · [开始使用](#开始使用) · [评测](#评测) · [数据与隐私](#数据与隐私) · [文档](#文档)

</div>

> **re-dsh-memory**：这是 [hr98w/dsh-memory](https://github.com/hr98w/dsh-memory) 的个人魔改分支，在 `re-dsh-memory` 分支继续开发。当前版本 0.2.4，基于上游 0.1.5，包含 DSH 0.3/0.4 兼容、可靠性加固、索引压缩、Windows 路径修复与工作区记忆筛选。原项目版权与 MIT 许可保持不变；本 fork 的修改与新增内容采用 MITNC-1.0（详见 [NOTICE.md](NOTICE.md)）。魔改记录见 [CHANGELOG.md](CHANGELOG.md)。本 fork 的包名是 `@icehomegre/re-dsh-memory`，已发布到 npm，可直接按下面的“npm 安装”安装。

## 让记忆延续到下一次对话

普通 Session 结束后，Agent 很容易忘记用户偏好、项目约束和已经验证过的经验。`dsh-memory` 把这些长期信息保存在用户本机的 Markdown 文件中，并在后续请求中只提供 Global 记忆和当前 Workspace 的记忆索引。

它不依赖外部记忆数据库或专用记忆服务，也不把所有历史对话塞回上下文：Agent 先看到小型索引，再使用 DSH 已有的文件搜索工具按需读取少量详细记忆。

## 评测

仓库内置与插件发布代码隔离的 [LoCoMo-10 评测](benchmark/locomo/README.md)，可对比无记忆 baseline、仅在线记忆、在线记忆加 Session 整理三种模式。评测文档提供 `conv-26` 和全部 10 个 sample 的可复制命令、环境变量、Judge、Score 与[交互式结果报告](https://hr98w.github.io/dsh-memory/)。

![LoCoMo-10 三种模式准确率对比](docs/assets/locomo10-accuracy.svg)

本次保留的完整结果中，Baseline 为 2.60%，Memory 为 73.05%，Memory + Consolidate 为 77.60%。完整结果、实验限制和逐题回答请查看交互式报告。

Baseline 不提供历史对话；两种记忆模式先读取历史形成记忆。每种模式保留一组完整结果，并非多次独立实验的平均值；这不是与完整上下文或其他记忆系统的横向比较。[实验复盘](docs/locomo-retrospective.md)记录了设置、观察和局限。

## 设计灵感：Claude Code × Codex

`dsh-memory` 没有引入向量数据库或独立记忆服务，而是组合了两类已经在 Coding Agent 中得到应用的简单机制：

| 灵感来源 | 借鉴的思路 | dsh-memory 的实现 |
|---|---|---|
| [Claude Code](https://code.claude.com/docs/en/memory) | 用精简的 `MEMORY.md` 作为索引，详细 Markdown 由 Agent 按需读取 | 自动提供 Global 记忆与当前 Workspace 索引，详细记忆通过 DSH 文件工具渐进式披露 |
| [Codex](https://learn.chatgpt.com/docs/customization/memories) | 从符合条件的历史 Session 中提取并整理可复用记忆 | 筛选已结束且稳定的 DSH Session，由独立、受限的整理 Agent 提出记忆变化 |

`dsh-memory` 融合了这两种思路：以 Markdown 分层保存和按需披露记忆，并从历史 Session 中持续提炼可复用的信息。

## 核心能力

| 能力 | 说明 |
|---|---|
| 本地 Markdown | 权威记忆保存在 `$DSH_HOME/memory`，用户可以直接阅读和备份 |
| Global / Workspace 隔离 | Global 保存跨项目偏好；项目事实只进入当前 Workspace |
| Claude Code 式渐进披露 | 先提供 Global 记忆与当前 Workspace 索引，详细 Markdown 只在相关时按需打开 |
| 安全写入 | Agent 与 Web UI 使用同一套写入机制，检测到并发修改时拒绝直接覆盖 |
| Codex 式 Session 整理 | 从已结束且稳定的历史 Session 中筛选证据，再由独立整理 Agent 更新 Global 与来源 Workspace 记忆 |
| 可观察性 | 每次整理保存结果记录；可选 Debug 日志记录阶段和错误链，但不复制对话正文或凭据 |
| 双语界面 | Memory 页面跟随 DSH Web 的中文或英文 locale |

## 工作方式

```text
Agent 请求
  └─ Global 记忆 + 当前 Workspace 的 MEMORY.md
       └─ Agent 按需搜索详细 Markdown

已结束的 DSH Session
  └─ 用户手动触发整理
       └─ 独立的整理 Agent 可多轮检查并提出 Global / 来源 Workspace 记忆变化
            └─ Host 校验证据、记忆归属和数据版本
                 └─ MemoryStore 原子写入并保存结果
```

模型只负责提出记忆变化；记忆归属、内容校验、版本检查和最终写入均由确定性的 Host 代码负责。

## 界面

Memory 会作为 DSH Settings 中的独立栏目出现：

| 页面 | 用途 |
|---|---|
| 全局记忆 | 查看和编辑自动提供给所有 Workspace 的 `GLOBAL.md` |
| 工作区记忆 | 浏览、筛选、创建、修改和删除当前项目的详细记忆 |
| 会话整理 | 按 Workspace 浏览稳定 Session，触发整理并查看最近结果 |
| 设置 | 从 DSH 已激活的文本模型中选择整理模型，并按需开启 Debug 日志 |

工作区记忆支持按名称、描述、类型或正文筛选，多个关键词需同时命中（忽略大小写）。

![re-dsh-memory 设置页面](docs/assets/memory-settings.png)

![工作区记忆筛选](docs/assets/workspace-search.png)

## 安装

### 环境要求

- DeepSeek Harness `^0.2.2-rc.5 || ^0.3.0-rc.2 || ^0.4.0-rc.1`（已支持 `0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.4.0-rc.1`），并且 `dsh web` 可以正常启动。
- 从源码构建还需要 Node.js `^22.19.0 || >=24.0.0` 和 pnpm。

### npm 安装

本 fork 使用包名 `@icehomegre/re-dsh-memory`；npm 上现有的 `@hr98w/dsh-memory` 是上游旧版，不含本 fork 的改动。

```sh
dsh plugin --profile web add @icehomegre/re-dsh-memory
```

然后完全重启 `dsh web`。Bundle 层和 Host ESM 入口在启动时加载，仅刷新浏览器不会应用 Host 代码变化。

### 从源码安装

克隆仓库后，在仓库根目录执行：

```sh
pnpm install
pnpm run build
dsh plugin --profile web add "link:$PWD"
```

保留源码目录，然后完全重启 `dsh web`。Bundle 层和 Host ESM 入口在启动时加载，仅刷新浏览器不会应用 Host 代码变化。

## 从旧版 dsh-memory 迁移

上游 `@hr98w/dsh-memory` 在没有设置 `DSH_HOME`、也没有 `HOME` 的 Windows 环境里，会把记忆写进启动目录的 `.dsh/memory`（例如 `%USERPROFILE%\.dsh\profiles\<profile>\.dsh\memory`）；本 fork 使用 `$DSH_HOME/memory`（默认 `~/.dsh/memory`）。升级后如果“工作区记忆”是空的，可以这样迁移：

- **页面导入**：打开“设置 → 记忆”。若 Host 发现可导入的旧库，顶部会显示「发现旧版 dsh-memory 数据」及待导入条数；点击「导入旧版记忆」。导入前会备份新旧两个目录，只复制缺少的记录并合并 `GLOBAL.md`，不会删除旧库；同名但内容不同的记录保持原样并提示数量。
- **命令行**：

  ```sh
  # 先 dry-run 看计划，不改任何文件
  npx -y -p @icehomegre/re-dsh-memory re-dsh-memory-migrate --from "C:\Users\you\.dsh\profiles\desktop\.dsh\memory"
  # 确认无误后真正写入（先备份两个根）
  npx -y -p @icehomegre/re-dsh-memory re-dsh-memory-migrate --from "C:\Users\you\.dsh\profiles\desktop\.dsh\memory" --apply
  ```

  `--to` 可指定目标根（默认按 `DSH_HOME`/用户目录解析为 `$DSH_HOME/memory` 或 `~/.dsh/memory`）；`--json` 输出 JSON。源码仓库里也可以直接 `node lib/migrate-legacy-memory.mjs …`（先 `pnpm run build`）。

如果 `DSH_HOME` 一直有设置，旧版与本 fork 使用的是同一个 `$DSH_HOME/memory`，通常不需要迁移。旧 workspace key 用 ASCII slug、新 key 保留中文，`scopeForCwd()` 会沿用已存在的旧 key 目录，所以 key 名称差异本身不会丢数据——需要处理的只是放错位置的旧根。

## 开始使用

先体验一次跨会话记忆：在测试 Workspace 中告诉 Agent：“记住，这个项目的发布检查代号是松果，每次发布前先提醒我检查回滚方案。”确认 `memory_update` 成功后，新建同一 Workspace 的 Session，问：“这个项目发布前有什么约定？”检查回答是否沿用了约定，并在“工作区记忆”中查看对应 Markdown。项目约定不要放入 Global。

在线记忆使用当前 Agent 的模型；下面的独立模型设置只用于手动 Session 整理。

1. 在 DSH 的 Models 页面配置并激活至少一个文本模型；API key 始终由 DSH 管理。
2. 打开“设置 → 记忆 → 设置”，选择 Session 整理使用的模型。
3. 在“全局记忆”保存跨项目偏好，在“工作区记忆”管理项目事实和约束。
4. 在“会话整理”中选择一个已经结束且稳定的 Session，点击整理。
5. 整理完成后检查结果；如需排错，可在设置页开启 Debug 后重新触发。

## 数据与隐私

默认数据布局：

```text
$DSH_HOME/memory/
├── GLOBAL.md
├── settings.yml
├── .locks/                             # 短时跨进程写锁文件
├── consolidator-workspace/             # 内部整理 Session 的专属 cwd
├── debug/<review-id>/attempt-<n>.jsonl # 仅在用户开启 Debug 后写入
├── reviews/<review-id>.md
└── workspaces/<workspace-key>/
    ├── MEMORY.md                        # 自动生成的索引
    └── <memory-name>.md                 # 权威详细记忆
```

- Web 管理页面只在本机访问时启用；`/memory` 通道沿用 DSH Connection 的 Host/Origin 与 browser-auth 准入（默认只接受 loopback）；
- Web 的记忆写入请求不会提交记忆根目录、绝对路径、cwd 或内部 Workspace key；页面顶部仅为本机诊断显示 Host 返回的记忆根目录；
- Debug 默认关闭，不记录对话证据、记忆正文、模型提议正文或 API key；
- `MEMORY.md` 是可重建索引，详细 Markdown 文件才是 Workspace 权威数据。

写入（Global、Workspace、receipt、settings）通过 `.locks/` 下的锁文件跨进程串行化，各 scope 的 revision CAS 仍会拒绝过期写入；读取不加锁，依赖整目录或整文件的 rename 发布。中断发布遗留的 `<workspace-key>.backup` 与陈旧 `.stage-*` 目录会在下次初始化时恢复或清理。锁文件基于本地文件系统的 advisory lock，网络共享目录或容器挂载不保证语义，仍建议同一 `$DSH_HOME` 只由主要的一个 DSH 进程写入。

“本地优先”指权威记忆保存在本机，并不表示所有模型处理都离线完成。正常 Agent 请求会把当前可见的记忆上下文发送给该 Agent 使用的模型；手动 Session 整理会把筛选后的对话内容、Global 记忆和当前 Workspace 记忆发送给设置页选择的模型服务商。请根据所用服务商的隐私政策决定是否启用相关功能。

安全问题请查看 [SECURITY.md](SECURITY.md)。

## 开发与验证

```sh
pnpm run typecheck
pnpm run test
pnpm run build
pnpm run check
```

提交代码前运行 `pnpm run check`。不同改动对应的人工验证方式见 [docs/development.md](docs/development.md)。贡献流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 文档

- [架构](docs/architecture.md)：已实现组件和 Host/Browser 请求流；
- [设计](docs/design.md)：稳定产品规则与第一版边界；
- [Session 整理设计](docs/session-consolidation.md)：完整流程、状态机和数据契约；
- [路线图](docs/roadmap.md)：已完成里程碑与后续方向；
- [开发指南](docs/development.md)：命令、验证矩阵和发布步骤；
- [LoCoMo-10 评测](benchmark/locomo/README.md)：隔离运行、Judge、Score 与成本统计；
- [决策记录](docs/decisions/implemented/)：非平凡架构、行为和协议选择。

## License

本 fork 自 [hr98w/dsh-memory](https://github.com/hr98w/dsh-memory)（MIT）派生。

- **上游代码及未修改部分**：© 2026 hr98w，[MIT License](LICENSE-MIT)
- **本 fork 的修改与新增内容**：© 2026 icehomegre，[MITNC-1.0](LICENSE)（MIT + NO CLAUDE）

两部分按各自范围同时适用；上游 MIT 许可及其授予的权利不被撤销。详见 [NOTICE.md](NOTICE.md)。
