# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-17。新会话阅读规则见 [AGENTS.md](AGENTS.md)。本页严格控制在 60 行以内，旧记录已归档。

## 当前执行

- **待验收：移动端 UED 升级 · 后续测试问题4（iOS 优先已完成）**（[需求](docs/specs/2026-12-17-mobile-ued-upgrade.md)）。
  - **改动**：1）标题规范补齐：`html` 增加 `text-size-adjust: 100%` 防 WebKit 选择性放大、`.adm-nav-bar .adm-nav-bar-title` 全局强制 `n+4`、补齐 `.pc-detail-info h3`（`n+4`）/ `h4`（`n+2`）与 `.subtool-list > h2`（`n+2`）；同时核查发现 `12.png` 对应旧版 Dec 15 Android `assets/public` 包，需在后续同步阶段重新 `build + cap copy android`；2）`PCDetailHeader` 标题第二行改为单行 `MiddleEllipsisPath` 展示当前工作目录 `cwd`（空值回退主机名）；3）收紧首页顶栏下方留白（`clamp(18px,7vh,56px)` → `24px`）及抽屉按钮上下间距（`PendingActionCard` 上方 `46px → 24px`、底部 `max(24px, safe-area)` 去重叠加，同步收敛 `.pc-detail-info`/`.pc-test-sheet`/排队队列弹窗）；4）`ProjectSessionList` 顶部 PC 卡片改为双行 Flex 布局，确保 `Token` 与右侧 `● 已连接` 水平居中对齐。
  - **验证**：`vitest` 定向 5 套件 **111/111 通过**、`tsc -b apps/mobile --noEmit` 通过、`git diff --check` 通过；未跑全量测试及原生构建（待用户 iOS 真机编译验收）。
  - **下一步**：待用户 iOS 真机验收通过后，将问题4（含 `cwd` 第二行、间距与 PC 卡片对齐）统一同步到 Android（含重新 `cap copy android`）和 HarmonyOS。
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
