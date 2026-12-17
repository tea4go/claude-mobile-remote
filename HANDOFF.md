# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-17。新会话阅读规则见 [AGENTS.md](AGENTS.md)。本页严格控制在 60 行以内，旧记录已归档。

## 当前执行

- **待同步（iOS 真机验收通过）：移动端 UED 界面间距、行高与布局改造**（[规范文档](docs/ued/ccPocket_界面间距与布局规范.md) · [PDF](docs/ued/ccPocket_界面间距与布局规范.pdf) · [需求](docs/specs/2026-12-17-mobile-ued-upgrade.md)）。
  - **改动**：1）`app.css` / `ui.ts` 引入 4px 栅格 `--space-*`、6 档圆角 `--radius-*`、6 档行高 `--line-height-*` 与控件高度 Token，全站页边距与顶栏首块缓冲统一 `16px`（极窄屏 `12px`），按钮收敛至 `46px`/`44px`、输入框 `48px`、列表行 `48~50px`；2）首页配对区自然靠顶，下方“全部电脑”保持无圆角扁平分隔列表、收起贴底，标题行固定 `36px` 零抖动、列表项 `padding: 8px` 与上方 `12px` 配对区节奏一致；设置/目录/编辑连接页统一为纯白分组卡；3）`ProjectSessionList` “当前主机”与主机卡间距 `12px`，展开态会话合并为 Inset Grouped 分组白卡、收起态目录保持无背景/无阴影零抖动并补足底栏留白；4）`BottomDrawer` 内置 `36×4px` Grabber，5 类抽屉右上角关闭钮统一 `36×36px` 圆形 `var(--detail-control)` 背景 + `CloseOutline`，AskUserQuestion 选项间距 `8px`，执行过程单条工具项包裹 `.activity-single-card`；5）`MessageFeed`/`MessageMarkdown`/`ToolDetailPage` 落地杂志级段前段后韵律。
  - **验证**：定向 `vitest` 8 套件（215/215）+ 回归套件（119/119、57/57）、`tsc -b --noEmit`、`git diff --check` 全通过；**iOS 真机验收通过**（含布局问题测试 1–3）。
  - **下一步**：将本次间距与布局改造，连同问题4/问题5一并同步至 Android（含 `build + cap copy android`）与 HarmonyOS（`ui/spacing.ets` + 各页面组件）。
- **待验收：移动端 UED 升级 · 后续测试问题5（iOS 优先已完成）**（[需求](docs/specs/2026-12-17-mobile-ued-upgrade.md)）。
  - **改动**：1）`MiddleEllipsisPath` 新增 `fitContent` 模式（监听父容器宽度并扣除兄弟元素与 `gap` 后调用与 `sessionList` 一致的 `fitPath` 截断），`PCDetailHeader` 改用显式 `.pc-detail-status__arrow` 与 `flex: 0 1 auto`，短路径箭头紧跟目录文本、长路径单行中间省略不换行；2）`ActivityGroup.css` 将 `.activity-list--compact .activity-row` 由 4 列 grid 改为 `flex` 并固定非标题子项不收缩，回复区与抽屉内右侧箭头垂直对齐；3）抽屉列表增加 `.activity-list--drawer`，独立 `.activity-entry` 加 `margin-inline: 6px`、`<details> summary` 水平 padding 收敛至 `4px`、时间轴连线改为 `:has(+ .activity-entry)`；4）`ProjectSessionList` PC 卡片首行（及首页电脑列表同模式）由 `align-items: baseline` 改为 `center`（消除 `overflow: hidden` 导致名称上漂错位），收紧两行 `gap: 4px` 与 `line-height: 1.35`。
  - **验证**：定向 `vitest` 5 套件 **104/104 通过**、`tsc -b apps/mobile --noEmit` 通过、`git diff --check` 通过；未跑全量测试及原生构建（待用户 iOS 真机编译验收）。
  - **下一步**：待用户 iOS 真机验收通过后，将问题4 与问题5 统一同步到 Android（含 `build + cap copy android`）和 HarmonyOS。
- **待同步（iOS 已提交 `fe08791`）：移动端 UED 升级 · 后续测试问题4**（[需求](docs/specs/2026-12-17-mobile-ued-upgrade.md)）：标题层级规范补齐、详情顶栏第二行 `cwd`、顶部与抽屉间距收敛、PC 卡片 `Token`/`● 已连接` 对齐；待问题5 iOS 验收后一并同步至 Android（含重新 `cap copy android`）与 HarmonyOS。
- **已完成（前序阶段）：移动端 UED 界面字号规范三端同步**（[字号规范](docs/ued/ccPocket_界面字号规范.md)）：iOS 真机验收通过；Android（`MainActivity.java` / `AndroidManifest.xml` / `SessionExperiencePlugin.java`）与 HarmonyOS（`ui/typography.ets` + `EntryAbility.ets` + 24 页面组件）同步改造并完成定向测试。
- **已完成：HarmonyOS 测试问题列表 2 修复**（[12-17 问题清单](docs/testing/2026-12-17-mobile-test-result.md)）：1）`decode.ets` `decodePCSnapshot` 增加 PC 级宽容回退（对齐 iOS，兼容长 `sessionTitle`、含换行 `titleSummary`、非 Z 时区时间戳与扩展字段，解决 `1fa86192` 会话 `subscribe` 成功却被解码拒收误报断线），`PCCatalogPage.ets` 补充订阅失败诊断日志；2）`MessageList.ets` 拆分 `footer` 中 model（`flexShrink(1)` 截断）与时间（`flexShrink(0)` 不截断）及 AI 标识。验证：`check-logic.cjs`（30 文件）+ `parity.test.cjs`（119/119）+ `summary.test.cjs`（2/2）+ `native.test.cjs`（57/57）、`git diff --check` 全通过；待 HarmonyOS 真机验收。
- **已完成：HarmonyOS 测试问题列表 1 UI 精修**（[12-17 问题清单](docs/testing/2026-12-17-mobile-test-result.md)）：目录头 `+` 对齐、copy 图标左右对齐、底部输入栏单行居中/点击非输入区失焦收起键盘/disabled 态对齐 iOS、AskUserQuestion 选项间距与多余底边修复（56/56 测试通过）。
- **已完成：12-17 列表 1–3 全部修复已同步至 Android 与 HarmonyOS**（[12-17 问题清单](docs/testing/2026-12-17-mobile-test-result.md)）：Android（`tsc` + 154/154 单测通过）与 HarmonyOS（30 文件逻辑检查 + 56/56 行为测试通过）。
- **已完成：iOS 测试问题列表 3（第 1–2 点全部修复并真机验收通过）**（[12-17 问题清单](docs/testing/2026-12-17-mobile-test-result.md)）。
- **已完成：iOS 测试问题列表 1 & 2（全部修复并真机验收通过）**（[12-17 问题清单](docs/testing/2026-12-17-mobile-test-result.md)）。
  - 列表 1（1.1 单选自动跳下一 tab、1.2 `openSession` 先 `subscribe` 后后台 `read`、唤醒分层预算 2.5s + 600ms 探活、首页 5s 轻量 `GET /pc` 轮询）与列表 2（后台 `offline`/预加载静默不误报 Toast、`pcRemote` 尊重显式超时、AI 提示移至 `.reply-meta--claude` 右侧不换行）均已通过单测与 iOS 真机验收。
- **P4 三端 `1.2.5` 签名测试包已完成发包与归档**（[发包记录](docs/testing/2026-12-16-mobile-1.2.5-test-release.md) · `.local-tools/releases/20261216-v1.2.5-test/run/`）。基于 `ad0b50b` 隔离副本构建（含同步修复工作区 `App.native.test.tsx` 1 条过期提示断言，未提交）：iOS `1.2.5 (31)` 849 项测试/签名校验通过并于 17:14:28 上传 TestFlight（按要求未查后台）；HarmonyOS `1.2.5 (1000075)` API 24 Release 邀请测试 APP 验签归档；Android `1.2.5 (17)` 华为推送 Release APK 验签归档；三份产物 `SHA256SUMS` 复核通过。

## 依赖与发版现状

- **SDK 依赖**：`go.mod` / `go.mod.base` 均使用 `claude-agent-sdk-go v0.1.9`；拉取依赖若 `sum.golang.org` 超时使用 `GOPROXY=direct GOSUMDB=off`。
- **最近发包**：三端 `1.2.5` 测试包（[记录](docs/testing/2026-12-16-mobile-1.2.5-test-release.md)）—— iOS `1.2.5 (31)` TestFlight 已上传；HarmonyOS `1.2.5 (1000075)` 邀请测试 APP 已签名归档；Android `1.2.5 (17)` 华为推送 APK 已签名归档（产物均位于 `.local-tools/releases/20261216-v1.2.5-test/run/`）。
- **未解决旧项**：WhaleTerm 侧 `backend/pcremote` 权限测试有 3 项历史失败待查（详见 12-16 归档）。

## 按任务回查

| 需要了解 | 查阅 |
| --- | --- |
| 当前 12-16 测试问题与验收 | [12-16 问题清单](docs/testing/2026-12-16-mobile-test-result.md)、[列表4验收](docs/testing/2026-12-16-ios-list4-check.md)、[列表3记录](docs/testing/2026-12-16-ios-list3-check.md) |
| 新版 PC 级设计与有效决策 | [PC 级设计](docs/specs/2026-12-03-pc-wide-remote-service-design.md)、[DECISIONS.md](DECISIONS.md)（D144–D162） |
| 详情状态展示规范 | [三端统一标准](docs/specs/2026-12-14-session-detail-status.md)、[UED 简版](docs/specs/SessionDetail-UED.md) |
| 历史交接归档（按需 grep，勿通读） | [2026-12-16](docs/HANDOFF-archive-2026-12-16.md)、[2026-12-03](docs/HANDOFF-archive-2026-12-03.md)、[2026-11-25](docs/HANDOFF-archive-2026-11-25.md)、[早期归档](docs/HANDOFF-archive.md) |
| D1–D143 历史决策归档 | [DECISIONS-archive-D1-D143.md](docs/DECISIONS-archive-D1-D143.md) |

`docs/` 沿用本地忽略规则。归档文件保留原文，按需用关键词搜索定位，不要整文件读入上下文。
