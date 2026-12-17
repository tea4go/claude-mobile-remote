# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-17。新会话阅读规则见 [AGENTS.md](AGENTS.md)。本页严格控制在 60 行以内，旧记录已归档。

## 当前执行

- **已完成：iOS 测试问题列表 2（第 1–2 点全部修复）**（[12-17 问题清单](docs/testing/2026-12-17-mobile-test-result.md)）。
  - 第 1 点（锁屏/后台久放切回 `SessionDetail` 绿灯已连接却弹错 Toast）：1）`PCRemotePage.tsx` 后台/锁屏期 `offline` 静默清理连接不挂错误 Toast；2）`PCModelServices.tsx` 未开抽屉的后台预加载失败不弹 Toast、打开抽屉自动重试；3）`pcRemote.ts` 尊重显式 `deadline`/`exactTimeout` 不再把 2.5s 唤醒预算与 8s 后台历史刷新砍回 1.5s；4）静默重连/探活成功后的后台增量历史刷新传 `null`（8s 超时）且失败静默不误报。
  - 第 2 点：`MessageFeed.tsx` + `app.css` 移除内容区顶部 AI 提示，改为每条 Claude 回复下方 `.reply-meta--claude` 最右侧不换行展示「内容均由AI生成，仅供参考」（长模型名自动省略截断）。
  - 验证：`PCRemotePage.test.tsx` + `PCModelServices.test.tsx` + `MessageFeed.test.tsx` + `pcRemote.test.ts` **89/89 通过**、`tsc -b --noEmit`、`git diff --check` 通过；**iOS 真机验收全部通过**（列表 1 + 列表 2）。
- **已完成：iOS 测试问题列表 1（第 1–3 点全部修复）**（[12-17 问题清单](docs/testing/2026-12-17-mobile-test-result.md)）：1.1 单选自动跳下一 tab；1.2 `openSession` 先 `subscribe` 后后台异步 `read`；第 2 点唤醒分层预算 2.5s + 半开探活 600ms 接力；第 3 点首页每 5s 轻量 HTTP `GET /pc` 静默轮询（103/103 定向单测通过）。
- **P4 三端 `1.2.5` 签名测试包已完成发包与归档**（[发包记录](docs/testing/2026-12-16-mobile-1.2.5-test-release.md) · `.local-tools/releases/20261216-v1.2.5-test/run/`）。基于 `ad0b50b` 隔离副本构建（含同步修复工作区 `App.native.test.tsx` 1 条过期提示断言，未提交）：iOS `1.2.5 (31)` 849 项测试/签名校验通过并于 17:14:28 上传 TestFlight（按要求未查后台）；HarmonyOS `1.2.5 (1000075)` API 24 Release 邀请测试 APP 验签归档；Android `1.2.5 (17)` 华为推送 Release APK 验签归档；三份产物 `SHA256SUMS` 复核通过。

## 依赖与发版现状

- **SDK 依赖**：`go.mod` / `go.mod.base` 均使用 `claude-agent-sdk-go v0.1.9`；拉取依赖若 `sum.golang.org` 超时使用 `GOPROXY=direct GOSUMDB=off`。
- **最近发包**：三端 `1.2.5` 测试包（[记录](docs/testing/2026-12-16-mobile-1.2.5-test-release.md)）—— iOS `1.2.5 (31)` TestFlight 已上传；HarmonyOS `1.2.5 (1000075)` 邀请测试 APP 已签名归档；Android `1.2.5 (17)` 华为推送 APK 已签名归档（产物均位于 `.local-tools/releases/20261216-v1.2.5-test/run/`）。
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
