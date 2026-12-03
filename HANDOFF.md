# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-03。新会话阅读规则见 [AGENTS.md](AGENTS.md)。

## 当前执行

- **下一步验收**：在实际 WhaleTerm 点击「PC 远程」，检查自动启动和出码、双标签切换、关闭后重开、连接管理，再用 iPhone 扫码完成 iOS 第二轮复测。
- **WhaleTerm 配对弹窗**：复用旧版布局和「扫码配对」「连接管理」。连接管理可刷新、撤销、停止，并在停止后指定地址启动。Vue 编译与模拟 Wails 流程通过，桌面和手机扫码待验。改动在 WhaleTerm 工作区，尚未提交。
- **iOS 测试问题2**：PC 卡片恢复刷新、测试和左滑删除本机配对，显示 IP 与按活动排序的目录。会话页使用 ccPocket 标题、单行状态、下拉重连及原导航手势。移动端 770 项、生产构建和 iOS 模拟器构建、安装、启动通过。remote-cli 已本地提交 `e027d32`。详见[测试清单](docs/testing/2026-12-03-pc-wide-ios-follow-up.md#测试问题2)。
- **文档整理**：启动必读缩为 AGENTS 与本页。历史交接完整保存在本地归档，新增按任务查阅入口。本轮仅验证文档。

## 待验收与依赖

- **新版 PC 服务**：检查换 IP 保持原授权、自动或下拉重连、目录省略号、返回手势、真实 Claude 原 ID 持久化、活跃轮次历史重叠、原生媒体和桌面双向状态。按[测试清单](docs/testing/2026-12-03-pc-wide-ios-follow-up.md)逐项记录。iOS 验收后再开放 Android 共享实现并同步 HarmonyOS。
- **第 2.5 项**：会话改标题和 PC 上实际删除已降优先级，尚未实施。删除范围包含终止目标运行中会话，按 D147 单独排期。
- **SDK 依赖**：本地 `go.mod` 使用工作区 SDK 替换。正式依赖基准待 SDK 新版本发布后更新。
- **旧协议兼容**：继续跟踪移动端重连消息顺序问题。v17 改造曾暂停并回退，恢复前重新确认方案。旧端真机复测涉及离线冷启动、锁屏续答、工具详情、旧 PC 降级和 VPN 门禁，详见归档与对应测试记录。
- **分发**：iOS 1.1.6（22）已上传，TestFlight 处理和安装待确认。Android 13 和 HarmonyOS 1000037 测试包已签名归档，待后台分发和设备验收。HarmonyOS 正式包、隐私入口和设备类型的验收按[正式发包手册](docs/harmony-release.md)及归档跟踪。[1.1.6 发包记录](docs/testing/2026-12-02-mobile-1.1.6-test-release.md)

## 按任务回查

| 需要了解 | 查阅 |
| --- | --- |
| PC 配对、目录、历史、续聊 | [PC 级设计](docs/specs/2026-12-03-pc-wide-remote-service-design.md)、[实施计划](docs/plans/2026-12-03-pc-wide-remote-service-plan.md)、D144–D147 |
| iOS 当前问题和复测步骤 | [iOS 第二轮测试清单](docs/testing/2026-12-03-pc-wide-ios-follow-up.md) |
| 旧版与发布的详细执行记录 | [2026-12-03 快照](docs/HANDOFF-archive-2026-12-03.md)、[2026-11-25 快照](docs/HANDOFF-archive-2026-11-25.md)、[早期归档](docs/HANDOFF-archive.md) |
| 旧版遗留事项 | 快照内搜索「待验收与后续」「重连」「HarmonyOS」或对应阶段、版本。包括图片重启恢复、SDK 超限、Intel Mac、旧版 PC 标识和断线 replay。 |

`docs/` 沿用本地忽略规则。新克隆按需从已有工作区取得相关资料。快照保留原文，内部相对路径按仓库根目录解释。
