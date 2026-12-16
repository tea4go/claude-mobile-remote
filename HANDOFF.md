# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-16。新会话阅读规则见 [AGENTS.md](AGENTS.md)。本页严格控制在 60 行以内，旧记录已归档。

## 当前执行

- **P4 本次提交**涵盖 iOS 列表 5–6、HarmonyOS 同步修复及 Harmony 专项列表 1–2。前台状态延续及列表 4 已随 fe3e7d8 提交。iOS 列表 1–6 已验收通过。规则见 D160、D161。
- Harmony 1.2.5（1000073）已构建、验签、覆盖安装并启动，设备版本核对通过。产物位于 .local-tools/harmony-pc-parity/ccPocket-1000073-debug.hap。下一步真机确认 Debug 日志面板右滑和系统返回只关闭面板，不回退底层页面。
- 提交前复核通过：移动端 10 文件 102 项定向测试与 tsc -b --noEmit，Harmony check-logic 30 文件及 native、parity 测试 173 项，git diff --check。本轮未重新构建或发布。

## 依赖与发版现状

- **SDK 依赖**：`go.mod` / `go.mod.base` 均使用 `claude-agent-sdk-go v0.1.9`；拉取依赖若 `sum.golang.org` 超时使用 `GOPROXY=direct GOSUMDB=off`。
- **最近发包**：iOS `1.2.4 (31)` TestFlight 已上传（[记录](docs/testing/2026-12-15-ios-1.2.4-testflight.md)）；Harmony 最近真机 Debug 包为 `1.2.5（1000073）`（`.local-tools/harmony-pc-parity/`）；Android 最近 Debug 包为 `apps/mobile/android/app/build/outputs/apk/debug/ClaudeMobileRemote.apk`（`1.1.1 (8)`，不含列表 1–4 改动）。
- **未解决旧项**：WhaleTerm 侧 `backend/pcremote` 权限测试有 3 项历史失败待查（详见 12-16 归档）。

## 按任务回查

| 需要了解 | 查阅 |
| --- | --- |
| 当前 12-16 测试问题与验收 | [12-16 问题清单](docs/testing/2026-12-16-mobile-test-result.md)、[列表4验收](docs/testing/2026-12-16-ios-list4-check.md)、[列表3记录](docs/testing/2026-12-16-ios-list3-check.md) |
| 新版 PC 级设计与有效决策 | [PC 级设计](docs/specs/2026-12-03-pc-wide-remote-service-design.md)、[DECISIONS.md](DECISIONS.md)（D144–D160） |
| 详情状态展示规范 | [三端统一标准](docs/specs/2026-12-14-session-detail-status.md)、[UED 简版](docs/specs/SessionDetail-UED.md) |
| 历史交接归档（按需 grep，勿通读） | [2026-12-16](docs/HANDOFF-archive-2026-12-16.md)、[2026-12-03](docs/HANDOFF-archive-2026-12-03.md)、[2026-11-25](docs/HANDOFF-archive-2026-11-25.md)、[早期归档](docs/HANDOFF-archive.md) |
| D1–D143 历史决策归档 | [DECISIONS-archive-D1-D143.md](docs/DECISIONS-archive-D1-D143.md) |

`docs/` 沿用本地忽略规则。归档文件保留原文，按需用关键词搜索定位，不要整文件读入上下文。
