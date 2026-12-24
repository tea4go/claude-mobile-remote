# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-24。旧进度见 [归档](docs/HANDOFF-archive-2026-12-24-pre-ios-release.md)。

## 当前执行
- **四项移动端 UI 优化已完成并双端真机验收通过（iOS + HarmonyOS）**：① 浅色主题 SessionDetail Markdown 行内代码配色（背景 `#E6EBF6`、文字 `#7B92BE`）；② 首页 PC List 注释点击“全部电脑”标题折叠功能；③ 设置页扁平绿色胶囊开关（浅色 `#34C759` / 暗色 `#30D158`）；④ 首页 PC 探测结果提示框上移避开底部构建号、补底色防穿透、去掉 PC 名称前缀并垂直居中右侧关闭按钮。前端定向单测（`MessageMarkdown` 18/18、`PCManagement` 24/24、`App` 63/63）、`tsc -b --noEmit`、Harmony `color.json` 校验与 `git diff --check` 均通过。
- iOS 1.0.0（37）已安装启动于 iPhone 17 Pro Max。已完成 [八张商店图](.local-tools/releases/20261224-v1.0.0-ios-release/screenshots/preview.png)，含权限、子代理、扫码及列表。用户名与 IP 已替换，Token 已遮盖。已复核预览、尺寸及 ZIP，待上传。
- iOS 商店资料已保存简体中文描述、关键词、审核备注、副标题及候选构建 1.0.0（37）；后台提示缺少出口合规证明。待核对加密问卷、截图、支持网址、联系人、版权、类别、年龄分级、隐私和中国大陆声明；审核演示及候选包尚待真机验证。详见发布准备记录。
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
