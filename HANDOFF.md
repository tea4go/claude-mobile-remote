# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-29。旧进度见 [归档](docs/HANDOFF-archive-2026-12-24-pre-ios-release.md)。

## 当前执行
- **已完成并经用户验收：`remote-cli` 独立命令行工具产品化（对标 Pairlet 无头 Daemon 定位）**。① PC 宿主闭环（`pc_sessions.go`）：`lazyHost` 延迟连接 + 单飞历史会话恢复续聊、补齐 `OwnsLiveSession`/`CatalogLiveStatuses`/`CatalogChanges`/`RenameSession`/`DeleteSession` 与 6 位手动 IP 配对；② 完整 CLI 与系统级常驻服务（`serve`/`start`/`stop`/`restart`/`service install|uninstall|status`/`status`/`pair`/`sessions`/`logs`/`doctor`/`config`/`version`/`help`），macOS `launchd` 采用 `SuccessfulExit=false` 避免主动 `stop` 被拉起；③ 预留 `pcTransport` 与 `--relay`/`relayUrl` 公网转发扩展口子；④ 已补齐一键安装脚本（`scripts/install.sh`、`scripts/install.ps1`）、跨平台 GitHub Release 工作流（`.github/workflows/release-cli.yml`）及根/子目录 README 文档。验证：`gofmt`、`go test -race -count=1 ./cmd/claude-mobile-remote`、`go vet`、Linux/Windows 交叉编译、`bash -n`、`git diff --check` 及用户实机验收均通过。
- iOS 1.0.0（37）ABM 审核 2.1 补件：[双语视频](.local-tools/releases/20261224-v1.0.0-ios-release/ccPocket-App-Review.mp4)及同目录 SRT 已生成。真机启动、配置 GIF 全 221 帧、扫码重试、IP 配对及会话操作，未演示推送。1080p 171.125 秒，完整解码通过，抽查同步与打码。
- 原归档已于 12-29 重装，未装修复包。原 GIF 含明文凭证，建议轮换。待确认录制系统版本、真机 QA 和视频验收，补齐审核回复及 Notes，未提交。
- PC 通知点击修复：授权刷新时保留通知页面标识，避免重挂载中断唯一待处理会话直达；新增 iOS/Android 集成回归旧代码失败、新代码通过，App.native 22 项通过、TS 通过。PCRemotePage 套件 35 通过、2 个前后台超时 Toast 用例失败（页面文件未修改，单独复跑仍失败）。待用户真机验收；完成通知仅有 PC 级匿名标识，无法可靠直达会话，需三端及宿主方案。
- edo iOS 推送已于 2026-12-29 恢复 production（`CMR_JPUSH_PRODUCTION=true`），重启后 active；原配置备份 `/etc/cmr-notify/notify.env.before-ios-development-20261229`。已安装的原始归档签名为 development，不能据此验证生产推送。
- 2026-12-29 已将 iOS 1.0.0（37）归档安装并启动于 iPhone 17 Pro Max；归档 Info.plist 的极光配置为 production，但实际签名 APNs entitlement 为 development（get-task-allow=true），不能验证正式生产推送。需用实际 TestFlight 37 或正确 production 签名的可安装分发包验证；用户待录屏和验收。
- **已完成：iOS 1.3.2（39）TestFlight 上传**。当前源码隔离构建、归档成功；Apple 16:52 返回上传成功并开始处理。按用户要求未额外验证或查询后台，测试分发待确认；归档与日志在 `.local-tools/releases/20261228-ios-1.3.2/`。
- iOS 1.0.0 发布待办已整理至 [发布准备与合规](.local-tools/releases/20261224-v1.0.0-ios-release/发布准备与合规.md) 最新章节；后台版权为空、需要登录仍勾选，自动审批拒绝修改，待处理。需完成中国大陆合规、出口问卷、支持页与审核演示；未提交审核。
- [iPad 商店图](.local-tools/releases/20261224-v1.0.0-ios-release/screenshots/preview-pad.png) 已按手机顺序制作，store-pad 下 8 张 2752×2064 RGB PNG 已复核预览、脱敏及 ZIP。原图来自 1.3.1，已隐藏首页构建信息，待上传。
- **已完成：iOS 1.3.1（38）TestFlight 上传**。当前源码隔离构建、归档成功；Apple 19:29 返回上传成功并开始处理。按用户要求未额外验证或查询后台，测试分发待确认；归档与日志在 `.local-tools/releases/20261224-ios-1.3.1/`。
- **四项移动端 UI 优化已完成并双端真机验收通过（iOS + HarmonyOS）**：① 浅色主题 SessionDetail Markdown 行内代码配色（背景 `#E6EBF6`、文字 `#7B92BE`）；② 首页 PC List 注释点击“全部电脑”标题折叠功能；③ 设置页扁平绿色胶囊开关（浅色 `#34C759` / 暗色 `#30D158`）；④ 首页 PC 探测结果提示框上移避开底部构建号、补底色防穿透、去掉 PC 名称前缀并垂直居中右侧关闭按钮。前端定向单测（`MessageMarkdown` 18/18、`PCManagement` 24/24、`App` 63/63）、`tsc -b --noEmit`、Harmony `color.json` 校验与 `git diff --check` 均通过。
- iOS 1.0.0（37）已安装启动于 iPhone 17 Pro Max。已完成 [八张商店图](.local-tools/releases/20261224-v1.0.0-ios-release/screenshots/preview.png)，含权限、子代理、扫码及列表。用户名与 IP 已替换，Token 已遮盖。已复核预览、尺寸及 ZIP，待上传。
- iOS 商店资料已保存简体中文描述、关键词、审核备注、审核联系人和候选构建 1.0.0（37）；后台提示缺少出口合规证明。截图、地区及候选包演示待最终复核，详见发布准备记录。
- iOS 1.0.0（37）归档及 TestFlight 上传成功，Apple 返回 processing；隔离源码、归档、日志和 [发布准备与合规](.local-tools/releases/20261224-v1.0.0-ios-release/发布准备与合规.md) 均在发布目录。Web 构建、归档版本核对及 git diff --check 通过；未核实 TestFlight 处理完成及真机验收。中国大陆安全评估、AI 备案及第三方授权适用性、ICP 与审核演示仍待确认；已记录中国大陆上架的 Code Pocket 可比案例；下一步核查后台详细问卷，向 Apple 确认适用性并准备材料。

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
