# HANDOFF.md — Claude Mobile Remote 当前交接

更新于 2026-12-07。新会话阅读规则见 [AGENTS.md](AGENTS.md)。

## 当前执行

- **非 Harmony 改动提交（2026-12-07）**：PC 目录浏览、iOS／Android 共享界面及相关决策准备提交；移动端定向 15 项测试、生产构建和 PC 服务及 CLI Go 测试通过。修正目录浏览决策编号为 D149；Harmony 代码和涉及 Harmony 的历史发包记录删除保留工作区。`docs/` 本地资料继续沿用忽略规则，Harmony 真机复测见下条。

- **Harmony 问题 2（2026-12-07）**：用户指出旧版已有 Origin 兼容问题；回查 [11 月交接归档](docs/HANDOFF-archive-2026-11-25.md) 后，为 PC 扫码配对、目录重连和改址认证统一显式设置服务已接受的 Origin，并补错误码与日志横向滚动。131 项测试、27 文件逻辑检查、API 24 Debug 构建和验签通过；1000042 已覆盖安装。真实扫码、Origin 是否为本次失败原因及横向滚动待手机复测。今后排查 Harmony 连接先回查归档中的 Origin 与切网经验；[问题记录](docs/testing/2026-12-07-pc-wide-harmony-follow-up.md)。

- **Harmony 扫码连接与日志问题（2026-12-07）**：扫码后先认证并保存授权，失败留在配对页；补齐 PC 连接诊断并默认显示 INFO。131 项测试、27 个逻辑文件检查、API 24 Debug 编译、签名及 Profile 校验通过；1000040 已覆盖安装到手机并核对版本。扫码及真实目录加载待用户复测，原连接失败的具体原因尚未确认。[问题记录](docs/testing/2026-12-07-pc-wide-harmony-follow-up.md)。

- **Harmony 问题清单关联**：已建立 Harmony 与 iOS 测试问题记录的相互链接，并在交接页提供 Harmony 入口；仅修改文档。

- **Harmony 测试包安装（2026-12-07）**：手机连接后，通过 HDC 覆盖安装已编译签名的 1000039 测试包成功，设备包信息确认版本 1.0.0（1000039）；未进行界面操作或 PC 联调，待用户真机验收。

- **Harmony 对齐 iOS 问题 1–11 和全目录选择**：已复核原生入口，修复复扫授权、改址校验、目录上下级浏览与新目录空会话、列表状态、历史定位、缓存清理和诊断。130 项测试、27 个逻辑文件检查、API 24 Debug 编译、1000039 测试包验签通过。HDC 未发现设备，本轮未安装；下一步使用签名包与当前 WhaleTerm 联调。[逐项验收与测试包记录](docs/testing/2026-12-07-harmony-pc-parity.md)。用户已确认 iOS 目录选择通过。

- **iOS 目录选择验收修复**：用户反馈旧弹窗仅列历史目录。已改为全页导航，WhaleTerm 实际宿主已启用浏览，本机 go.mod 指向当前 remote-cli。移动页面 13 项测试（含返回父目录再选子目录）、WhaleTerm 适配包测试、生产与 iOS 模拟器构建通过。用户已确认功能通过。

- **纠正 WhaleTerm 错误包路径（2026-12-07）**：三个导入已改回已有 `pcremote`，共享包补齐成功配对和认证重连计数及测试。共享包测试、WhaleTerm 适配包编译和使用临时 modfile 的 `go mod tidy` 通过；真机未验证。WhaleTerm 本地仍有 `backend/pcremote/protocolserver` 副本和注释掉的 replace，未再作为依赖使用，暂予保留以免删除现有文件。

- **Standalone PC 目录浏览（2026-12-07）**：已实现已配对 Standalone 的按权限浏览、路径跳转及无历史目录新建，沿用 cc-haha 的最近目录和逐级浏览交互。Go 全量测试（临时 modfile 使用本地 SDK）、移动端 779 项测试、生产构建和 iOS 模拟器构建通过。待 iPhone 联调操作与实际 Claude cwd，Android 共享界面待设备验证，HarmonyOS 待接入。见[验证记录](docs/testing/2026-12-07-standalone-directory-browsing.md)。

- **修正 WhaleTerm PC 服务接入（2026-12-07）**：已恢复直接引用 remote-cli 的 `pcremote`，移除多余嵌套模块配置，将配对计数、认证后更新设备名和旧名称存储兼容合入共享包。共享包与 WhaleTerm 定向 Go 测试通过，WhaleTerm 使用其现有本地替换的临时 modfile 执行 `go mod tidy` 通过，两仓库 `git diff --check` 通过。原副本备份在 `/private/tmp/whale-protocolserver-backup.TgK7rB/protocolserver`；真实设备联调未验证。

- **PC 配对设备名称（2026-12-07）**：配对请求可选传设备名称，公共服务兼容旧授权文件并向宿主提供 `Devices()`；iOS 取系统名称、Android 和 Harmony 取型号，浏览器使用通用名称。PC 服务配对、重启及旧存储测试，WhaleTerm 使用临时本地依赖的 pcremote 测试，移动端定向测试与生产构建、iOS 模拟器构建、Android Java 编译、Harmony 126 项测试及逻辑检查通过。Harmony SDK 构建因工具链当前未挂载未完成，三端真机配对未验证。WhaleTerm 当前依赖发布版 remote-cli，正式联调需更新依赖或配置本地替换；旧授权不会自动补名称，需重新配对。

- **远程会话权限修复（2026-12-07）**：WhaleTerm 远程适配区分本次与本会话允许，SDK 回调复制建议并限定为 session，缺少建议时拒绝；三端协议不变。定向回归测试及 WhaleTerm `git diff --check` 通过。相关包全量测试有 3 项失败：两个队列同步测试报 `session unavailable`，`TestRespondPermissionBroadcastsResolution` 报 `sink got []`，单独重跑仍失败，原因待查；真实手机与 Claude 联调尚未验证。下一步更新 WhaleTerm 后用手机验证本次与本会话审批效果，并排查上述测试失败。

- **Harmony 真机安装（2026-12-07）**：T7 上 6.1.1 / API 24 工具链检查通过；修复 `PCCatalogPage` 的 ArkTS 初始化和组件方法命名错误后，当前源码 Debug HAP 构建通过。126 项测试、27 个逻辑文件检查及 `git diff --check` 通过。隔离副本使用 1.0.0（1000038）构建并以既有 team-debug-1028 材料签名，ZIP、华为验签和 Profile 比对通过；手机 `hdc install -r` 返回安装成功，查询版本为 1000038，EntryAbility 启动成功。测试包位于 `/private/tmp/cmr-harmony-device-20261207/device-signed.hap`，SHA-256 为 `0c10a1e12d42b4efbe27952d19b1de92e298ab0f6efb9eccd40890700b9951fa`。源工程版本未改，未卸载数据。实际界面和 PC 联动尚待真机验收，不能据此认定 iOS 问题 1–11 已全部验收完成。

- **Harmony PC 功能移植进行中**：已接入 PC 扫码和验证码配对、HUKS 授权保存、电脑探测及编辑、目录缓存与刷新、会话新建/改名/删除、历史分页和实时订阅，并复用原生会话页的附件、录音、审批、队列和工具详情。新增首次历史与订阅排序、历史/实时去重、前后台重连、草稿缓存及旧缓存迁移等处理。Harmony 自动测试 124 项及 26 个逻辑文件检查通过；这些检查不覆盖 ArkUI 编译或设备操作。

- **未完成及下一步**：已补齐目录及会话按最近活动排序、纯工具执行时的停止和队列干预目标、PC 页面边缘返回，以及删除缓存清理；新建空会话不再先查询尚不可用的历史。仍须按 iOS 问题 1–11 逐项复核，重点验证历史滚动与定位、导航手势、刷新交互、原生媒体及 PC 双向同步；工具链及真机安装结果见上条，目前不能认定移植全部验收完成。

- **Android 与 HarmonyOS 第一阶段同步进行中**：Android 已开放共享的 PC 配对、目录和会话功能，首次启动清理旧缓存；移动端 777 项测试、Android/iOS 导航定向测试、生产构建和 Android debug 编译通过，尚未真机联调。HarmonyOS 已开始移植，当前覆盖范围见上条；旧功能 119 项测试及逻辑检查通过，不代表新版已完成。本机未发现原记录的 Harmony 工具链路径。下一步实现 HarmonyOS PC 级功能并完成 SDK 构建及两端真机验收。

- **iOS 1.1.8（24）TestFlight**：777 项移动端测试、lint（有警告）、生产构建、Release 归档、分发签名及版本与资源核对通过。2026-12-04 17:03 Apple 确认上传成功并开始处理；后台处理完成、测试组关联和可安装状态尚未核实。详见[发包记录](docs/testing/2026-12-04-ios-1.1.8-testflight.md)。

- **第一阶段 iOS 功能测试**：用户确认测试已结束。各轮修复和自动验证见下方记录，设备端逐项复测结果以测试记录为准。

- **iOS 测试问题11**：已修复 PC 历史工具调用和结果被丢弃的问题。Go 测试、移动端相关 37 项测试和生产构建通过，已同步 iOS 资源。待更新 WhaleTerm 和 iPhone 后，重新进入已有会话复测步骤及详情。

- **iOS 测试问题10**：已修复图片预览和历史恢复、桌面删除刷新、步骤抽屉与工具详情、取消后的子任务计时及列表时间。776 项移动端测试、生产构建及两端相关 Go 测试通过，已同步 iOS 资源。待新版 WhaleTerm 与 iOS 真机联调。

- **iOS 测试问题9**：已按 PC 目录清理失效缓存，恢复图片、发送状态及队列操作，WhaleTerm 接入桌面激活和后台任务审批归属。776 项移动端测试及共享服务、WhaleTerm 相关 Go 测试通过，移动端生产构建、iOS 资源复制和 WhaleTerm 编译成功。待两端使用本轮代码真机联调。

- **iOS 测试问题8**：已说明缓存会话来源并修正在线状态，补齐 HTTP 服务查询、PC WebSocket 请求和宿主诊断日志。776 项移动端测试与生产构建通过，已同步 iOS 资源，待真机复测。

- **iOS 测试问题7**：两个入口均在创建成功时更新列表；PC 服务按创建时间返回空会话，WhaleTerm 支持删除未发消息的草稿。776 项移动测试、生产构建和两端相关 Go 包测试通过，已同步 iOS 资源。待真机与更新后的桌面端联调。

- **iOS 测试问题6**：已修复详情边界重复定位，移除列表标题箭头，并统一刷新指示器位置。776 项移动测试与生产构建通过，已复制 iOS 资源，待真机复测。

- **iOS 测试问题5**：已修复详情滚动、前台重连和目录交互，改名与删除接入 WhaleTerm。移动端 776 项测试、iOS 模拟器构建及两端 Go 测试通过，真机复测待验。

- **iOS 测试问题4**：已修复详情首屏定位、历史分页阅读位置及列表状态缺失。775 项移动测试、生产构建和 iOS 模拟器构建通过；真机滚动手感与桌面状态对照待验。

- **开发规则调整**：已移除日常开发逐环节确认、任务复述及固定进展说明的约束，明确自主推进与用户决策边界。本次仅改文档，差异检查通过。

- **iOS 1.1.7（23）TestFlight**：已上传，Apple 确认收到并开始处理。包含当前 PC 级服务客户端及三轮 iOS 修复。774 项移动测试、lint（有警告）、生产构建、Release 归档、分发签名及包内版本校验通过。待后台处理完成后在真实 iPhone 安装并与 WhaleTerm 联调。见[发包记录](docs/testing/2026-12-03-ios-1.1.7-testflight.md)。

- **iOS 测试问题3**：8 项已修复。774 项移动测试、生产及 iOS 模拟器构建、安装、启动通过。模拟器用测试数据测得六个转场的中间位置，45 条会话滚到底时新建按钮位置稳定。下一步在真实 iPhone 和 WhaleTerm 上验收刷新期间左滑与进入详情、编辑保存及固定按钮。见[第三轮记录](docs/testing/2026-12-03-pc-wide-ios-follow-up.md#第三轮修复与验证)。

- **下一步验收**：在实际 WhaleTerm 点击「PC 远程」，检查自动启动和出码、双标签切换、关闭后重开、连接管理，再用 iPhone 扫码完成 iOS 第二、三轮复测。
- **WhaleTerm 配对弹窗**：复用旧版布局和「扫码配对」「连接管理」。连接管理可刷新、撤销、停止，并在停止后指定地址启动。Vue 编译与模拟 Wails 流程通过，桌面和手机扫码待验。改动在 WhaleTerm 工作区，尚未提交。
- **iOS 测试问题2**：PC 卡片恢复刷新、测试和左滑删除本机配对，显示 IP 与按活动排序的目录。会话页使用 ccPocket 标题、单行状态、下拉重连及原导航手势。移动端 770 项、生产构建和 iOS 模拟器构建、安装、启动通过。remote-cli 已本地提交 `e027d32`。详见[测试清单](docs/testing/2026-12-03-pc-wide-ios-follow-up.md#测试问题2)。
- **文档整理**：启动必读缩为 AGENTS 与本页。历史交接完整保存在本地归档，新增按任务查阅入口。本轮仅验证文档。

## 待验收与依赖

- **新版 PC 服务**：检查换 IP 保持原授权、自动或下拉重连、目录省略号、返回手势、真实 Claude 原 ID 持久化、活跃轮次历史重叠、原生媒体和桌面双向状态。按[测试清单](docs/testing/2026-12-03-pc-wide-ios-follow-up.md)逐项记录；Android 待真机验收，HarmonyOS 待移植。
- **第 2.5 项**：测试问题5已接入宿主改名和删除方法，待使用测试会话验收。
- **SDK 依赖**：本地 `go.mod` 使用工作区 SDK 替换。正式依赖基准待 SDK 新版本发布后更新。
- **旧协议兼容**：继续跟踪移动端重连消息顺序问题。v17 改造曾暂停并回退，恢复前重新确认方案。旧端真机复测涉及离线冷启动、锁屏续答、工具详情、旧 PC 降级和 VPN 门禁，详见归档与对应测试记录。
- **分发**：Android 13 和 HarmonyOS 1000037 测试包已签名归档，待后台分发和设备验收。HarmonyOS 正式包、隐私入口和设备类型的验收按[正式发包手册](docs/harmony-release.md)及归档跟踪。[1.1.6 发包记录](docs/testing/2026-12-02-mobile-1.1.6-test-release.md)

## 按任务回查

| 需要了解 | 查阅 |
| --- | --- |
| PC 配对、目录、历史、续聊 | [PC 级设计](docs/specs/2026-12-03-pc-wide-remote-service-design.md)、[实施计划](docs/plans/2026-12-03-pc-wide-remote-service-plan.md)、D144–D147 |
| iOS 当前问题和复测步骤 | [iOS 第二轮测试清单](docs/testing/2026-12-03-pc-wide-ios-follow-up.md) |
| HarmonyOS 当前问题和复测步骤 | [HarmonyOS 测试问题清单](docs/testing/2026-12-07-pc-wide-harmony-follow-up.md)、[功能复核与真机验收](docs/testing/2026-12-07-harmony-pc-parity.md) |
| 旧版与发布的详细执行记录 | [2026-12-03 快照](docs/HANDOFF-archive-2026-12-03.md)、[2026-11-25 快照](docs/HANDOFF-archive-2026-11-25.md)、[早期归档](docs/HANDOFF-archive.md) |
| 旧版遗留事项 | 快照内搜索「待验收与后续」「重连」「HarmonyOS」或对应阶段、版本。包括图片重启恢复、SDK 超限、Intel Mac、旧版 PC 标识和断线 replay。 |

`docs/` 沿用本地忽略规则。新克隆按需从已有工作区取得相关资料。快照保留原文，内部相对路径按仓库根目录解释。
