# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-23。新会话阅读规则见 [AGENTS.md](AGENTS.md)。本页严格控制在 60 行以内，旧记录已归档。

## 当前执行
- **待 iOS & HarmonyOS 真机验收：12-23 测试问题列表 1 & 2**（[问题清单](docs/testing/2026-12-23-mobile-test-result.md)）。前序首页 HTTP 探测与 WS 心跳解耦及断线检测已通过真机验收。共享端与 HarmonyOS 均已同步完成：1) 会话详情复制成功弹 Toast（iOS/Android 带绿色 `CheckCircleFill`，HarmonyOS 走系统 Toast）、按钮切换同色加粗勾选 SVG 1.8s 复原；2) 首页 IP 输入框聚焦隐藏底部版本栏；3) 已配对 PC 输入 IP 先查 `/pc` 复用凭证直连跳过 6 位码；4) `pcremote` + WhaleTerm 6 位码弹窗配对成功 800ms 自动关闭；5) 目录/详情页补齐 5s 应用层心跳 + 前台有界退避自动重连，且同一次断联周期仅弹一次错误 Toast（后续退避重试静默，连接恢复或手动重连/刷新后重置）。验证：Go `pcremote -race`、WhaleTerm 编译、共享端 `tsc` 与定向测试、两仓 `git diff --check` 全通过；待真机编译验收。本次按用户要求整理上述改动并提交；本次复核 `git diff --check`，未重复运行既有测试。
- **已实现，待真机验收：PC 在线连接设备列表**。三端配对和常驻连接认证发送设备名称与系统，共享服务仅在内存记录认证连接信息，WhaleTerm 展示；旧客户端显示未知。共享服务 Go、WhaleTerm 连接生命周期、移动端协议测试及 tsc、Harmony 逻辑检查通过；需重编桌面与手机并真机验证，发布 WhaleTerm 前更新共享依赖版本。
- **真机验收通过：Harmony 测试问题列表 2**。全局审查返回按钮位置，会话详情、工具详情、电脑会话列表和编辑连接页统一为距离左边缘 16vp，与配对、设置和目录选择页一致。Harmony 逻辑检查 30 文件及 diff --check 通过；用户确认真机验证通过。
- **待真机验收：12-22 iOS 列表 2 与 Harmony 列表 1**。用户反馈目录加号过大后，已缩小共享端与 Harmony 目录加号并保留点击区域；共享端对齐标题；Harmony 底部新建加号放大、问答每个答案加绿色勾选并移除标题勾号、剪贴板写入串行化。Harmony 复制反馈为系统 Toast 不占消息布局，宽按钮直接修改按钮背景并使用自身圆角，无对应伪元素问题。共享端 ProjectSessionList 19/19（缩小后重跑）、tsc，Harmony 剪贴板定向测试 1/1、逻辑检查 30 文件及 diff --check 通过；未原生编译，待 iOS / Harmony 真机验收（Android 共享端亦待验收）。
- **已完成：iOS 1.2.9（35）TestFlight 上传**。隔离副本归档及 xcodebuild 上传成功，按用户要求未额外验证；App Store Connect 后台处理和测试分发待确认。日志及归档位于 .local-tools/releases/20261222-ios-1.2.9/。
- **已完成：12-22 iOS 测试问题列表 1，第 1–4 点真机验收通过**。问答标题移除勾号、每个答案增加绿色勾选图标；复制成功反馈不换行，原生剪贴板写入串行化（含失败回退），避免快速复制乱序。共享端 4 套件 68/68、tsc、diff --check 通过。第 4 点宽按钮修复：Ant Design Mobile 按压伪元素继承按钮实际圆角，覆盖主/次按钮、PC 编辑、目录新建及审批/问答操作；6 套件 102/102 通过。用户确认验证通过；Android 共享代码覆盖，待 Android 真机验收。
- **已完成：Harmony 2.0.0 审核视频**。发布目录 videos/ 下 5 条 1080p MP4 共 11.30 MB，双端剪辑、中文字幕及配置令牌遮挡已抽查，全部解码通过。待人工复看后上传。
- **已完成：Harmony 手机构建与安装**。当前源码修复 `pcConnection.ets` 三处 ArkTS 编译错误后，API 24 Debug 签名构建成功，保留数据覆盖安装并启动手机；设备版本 2.0.0（1000090）。Harmony 逻辑检查 30 文件及 `git diff --check` 通过；功能待真机验收。
- **已完成：HarmonyOS 2.0.0 发包与设备安装**。构建号 1000090、显示构建时间 2026-12-22 11:04；发布签名 Release APP 已验签，AppTest 与正式包为同一产物的两份副本；Debug HAP 已安装并启动手机、Pad 和 PC 模拟器，三台版本一致。产物及记录在 `.local-tools/releases/20261222-v2.0.0-harmony-release/`；后台上传、安全评估、截图录屏和真机功能验收待用户执行。
- **Harmony 列表刷新异常已修复，待真机复验**。用户确认上轮两项验收通过。刷新失败或超时后 processing、need_check 显示为 interrupted，成功后恢复。按钮断言已适配自定义布局，在线探活超时已修复。7 项定向测试、30 个文件逻辑检查及 diff --check 通过。下一步真机确认异常与恢复。
- **已完成：鸿蒙真机安装**。当前 2.0.0（1000090）Debug 签名包构建、保留数据覆盖安装及启动成功，设备版本已核对；等待回答和通知点击已通过用户真机验收。
- **鸿蒙真机验收通过：PC 通知与 AskUserQuestion**。用户确认通知点击及手动进入详情后的问答修复通过；D164 唯一待处理会话直达，多条显示列表。WhaleTerm TestPCLateQuestion、鸿蒙通知专项 2 项、共享端通知测试与 tsc、两仓 diff --check 通过；iOS / Android 真机未验收。
- **已完成：鸿蒙 2.0.0（1000090）真机安装**：当前代码 Debug 签名构建、保留数据覆盖安装及启动成功，版本已核对。PC 推送需重新运行含修复的 WhaleTerm 并真机验收。
- **PC 推送代码已接入，待真机**。D163，WhaleTerm 本地 go.mod replace 引用本仓库，发布前需同步依赖。CLI 和 WhaleTerm 异步发送，三端按授权登记，点击打开电脑会话列表。Go pcremote/push race、CLI PC 定向、WhaleTerm pcremote 编译、移动端通知 6 项和 tsc、鸿蒙推送专项和逻辑检查、两仓 diff --check 通过。鸿蒙 native 整文件重连顺序、拉取超时两项失败，进程未退出已停止。需重编两端，连接并开启通知后验证后台审批及完成送达，未发包或改 edo。
- **已完成：HarmonyOS 最新代码真机安装**：1.2.7（1000081）Debug 签名构建成功，USB 覆盖安装并启动；未追加测试，待用户真机验收。
- **已完成：HarmonyOS 真机安装**：当前代码 1.2.7（1000080）Debug 签名构建成功并覆盖安装、启动；修复 `PCCatalogPage.ets` 抛出异常 ArkTS 类型编译错误。定向 parity 测试有心跳超时断言失败（旧 1500ms 预期待核对）；界面待真机验收。
- **已完成 iOS 真机验收：iOS 测试问题列表 1（第 1–3 点）与列表 2（第 1–2 点）已通过验证（[12-21 问题清单](docs/testing/2026-12-21-mobile-test-result.md)）**。1）网络预算分层（探测/建连 2.5s、锁屏唤醒 3.0s、历史/翻页/工具详情 8.0s），首页冷启动/回前台走轻量 `GET /pc` 并支持唤醒瞬时失败 300ms 重试；2）修复 `PCRemotePage` 重连详情竞态与短预算截断，唤醒探活改用轻量 `ping`（兼容旧版 `unknown_request`）并新增 25s 前台心跳，`pcremote/service.go` 新增 RFC 6455 Ping/Pong（25s/70s）、无状态 `ping` 与有界异步 `history`；3）收紧 `SessionDetail` Claude 回复 AI 标识间距，修复新版 iOS 首页左滑探测后点击 PC 无反应，修复 Markdown 表格圆角边框被裁切（外框圆角 + 内表 `border-style: hidden`）；4）修复 `internal/transport/protocol.go` `validateQuestions` 误拒绝省略 `header` 的 `AskUserQuestion`（`PendingActionCard.tsx` 补正文兜底；WhaleTerm `session_host.go` 需同步放宽该规则）。验证：`go test -race ./pcremote`、`go test ./internal/transport`、前端定向单测、`tsc -b --noEmit`、`git diff --check` 全通过；下一步按需同步 HarmonyOS 与 WhaleTerm。
- **待 HarmonyOS 真机验收：Light 宽按钮样式与新 `home.svg` 已同步至 HarmonyOS**。共享端（iOS/Android）Light 宽按钮按 `ios-light.png` 精修已确认；HarmonyOS 同步更新 `base/element/color.json`（主宽按钮 `#FFFFFF` / `#565769` 框 / `#525B64` 字 / `#00000000` 无阴影；次宽按钮透明 / `#D8D7DC` 框 / `#575B66` 字；Dark 不变）、`base/media/{pair_scan,test_connect_in_button}.svg` 同步 `#575B66`、`{base,dark}/media/nav_home.svg` 同步新版 `home.svg`（Light `#242424` / Dark `#eeeeee`）。验证：HarmonyOS `parity.test.cjs` + `native.test.cjs` 181/181、SVG XML / `color.json` 校验、`git diff --check` 全通过；未构建真机包，待用户编译上机复测 Light/Dark 宽按钮与首页图标。
- **已完成：三端 1.2.7 测试发包**：源码 2d2a4f6；iOS 33 已获 Apple 接收，HarmonyOS 1000079、Android 19 已签名归档；详见 [发包记录](docs/testing/2026-12-18-mobile-1.2.7-test-release.md)，分发及真机验收待用户处理。
- **已完成：HarmonyOS 1.2.7 真机安装**：隔离构建 1.2.7（1000078）调试签名包，覆盖安装及启动成功，手机版本已确认；未追加全量测试，界面待用户验收。
- **已完成：HarmonyOS 最新代码真机安装**：API 24 Debug 签名构建成功，USB 覆盖安装并启动成功；未追加全量测试，待用户复测同步问题及布局。
- **Harmony 同步后测试问题1 已改，待真机复测**。线框 SVG 移除强制填色，补齐主题资源；PC 目录会话首尾圆角、组内分隔并保留左滑；设置双列圆点标签、权限/模型/问答统一选中色与描边。修正分页测试对常量装饰器的识别。native/parity/typography/pagination 189/189、SVG XML 解析和 git diff --check 通过。已重新构建安装，下一步按图6、7及明暗图标复测。
- **已完成：HarmonyOS 真机安装**：当前工作区代码 API 24 Debug 签名构建成功，USB 覆盖安装并启动成功（1.2.5 / 1000077，保留数据）；未追加全量测试，界面和交互待用户验收。
- **布局测试11 已同步，待 Android / HarmonyOS 真机验收**。用户确认 iOS 修改版通过。Android 复用现有共享宽按钮 CSS。HarmonyOS 9 个宽按钮适配明暗主次、阴影和按压，保留红色拒绝、横排按钮与原生通知开关。共享端定向 138/138、HarmonyOS native/parity/typography 180/180、git diff --check 通过。未重新构建安装，下一步检查首页、编辑电脑、目录新建和待办。

- **待 Android / HarmonyOS 真机验收**：[UED 需求](docs/specs/2026-12-17-mobile-ued-upgrade.md) “android/harmony同步”之后测试4–5、间距规范和布局1–10，用户确认 iOS 全部通过。Android 复用共享 UI 并同步窗口/WebView 亮暗底色。HarmonyOS 更新配对和左滑探测、会话列表与详情、目录截断、工具行、AI 两行、选择项与标签、黑白主题和抽屉。保留布局3撤回居中、测试10不加高标题。
  - 验证：共享端 6 套件 130/130、tsc -b --noEmit、Android 离线 compileDebugJavaWithJavac、HarmonyOS native/typography/parity 179/179（含拖动边界）、assembleHap、git diff --check 通过。未发包。下一步两端检查深浅色与键盘、左滑探测、长路径、问答与各类抽屉起拖/滚动/关闭。
- **已完成：三端 1.2.6 测试发包**：iOS 32 已获 Apple 接收；HarmonyOS 1000076、Android 18 已签名归档，详见 [发包记录](docs/testing/2026-12-17-mobile-1.2.6-test-release.md)。该批包早于本次同步；后台分发与安装待用户处理。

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
