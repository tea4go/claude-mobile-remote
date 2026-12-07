# Claude Mobile Remote 产品需求文档

## 按任务查找

- 新版 PC 服务及验收：查 [PC 级设计](docs/specs/2026-12-03-pc-wide-remote-service-design.md) 和 [P4 实施计划](docs/plans/2026-12-03-pc-wide-remote-service-plan.md)。
- 旧版单 Session：查本文「核心流程」「首期范围」「首期验收标准」。移动端后续行为查对应专题及 [DECISIONS.md](DECISIONS.md) 的后续修订。
- 当前进度和待验收：查 [HANDOFF.md](HANDOFF.md)。

新版 PC 级服务遵循 D144、D145 及 docs/specs/2026-12-03-pc-wide-remote-service-design.md。下文单 Session 授权、列表及缓存约定适用于旧服务。


> 2026-10-27 E3 最新状态：D102 将极光目标从当前账号不允许的 tag 改为 Registration ID；固定文字提醒与点击本地 Session 定位不变。edo 新服务已部署并验证登记路径，Apple Push/APNs 配置及 Debug 签名已就绪；用户已验证真实手机系统通知送达；点击详情修复已完成源码与移动定向回归，待重新构建真机验收。详见 `docs/specs/2026-10-27-https-jpush-design.md` 与 `docs/testing/2026-10-27-https-jpush-result.md`。
> 2026-10-21 iOS 人工反馈补充：图片预览、上传不断线、工具结果正文、抽屉内部滚动、运行中停止/加载状态、PC 分层与机器名纳入本轮修复。极光 JPush 的 APNs 通知替代仅在线本地提醒作为后台/退出通知目标；SDK 与 PC 发送链路可先实现，实际送达待 AppKey/APNs/PC 凭证配置与真机验收。协议 v4 保留 v2/v3 兼容；详见 `docs/specs/2026-10-21-ios-feedback-design.md` 和 `docs/testing/2026-10-21-ios-feedback-result.md`。

> 2026-10-27 路线修订：按 D100 取消公司内网真实会话的公网 Relay。WhaleTerm 通过已验证可达的 HTTPS 路径向 edo 发送最小通知事件，由 edo 调用极光等平台实现后台/退出后的系统通知；实时会话仍使用 LAN/VPN 直连。剩余任务和门禁见 `docs/plans/2026-10-27-remaining-work-and-offline-notifications-plan.md`。

## 一、产品目标

用户在电脑上通过 Standalone CLI 创建或恢复 Claude Session；离开电脑前扫描当前会话二维码，即可在手机上继续查看进度、发送消息和处理任务。新增目标：已配对手机可在该 CLI 的工作目录创建另一独立 Claude Session，旧会话继续运行；同一 CLI 进程管理多个 Session。移动端可保存、同步并切换多个已配对 Session。

> 产品定位：远程接力当前 Claude 会话，不做全量 Claude 历史管理器。
>
> 首期交付对应里程碑 A，按 A1–A6 的独立门禁推进；A6 先用局域网跨机器桌面浏览器验证网络闭环，手机/VPN 真机验收在 C2 完成。

## 二、目标效果

| 阶段 | 目标 | 效果 |
| --- | --- | --- |
| 前期 | 单会话接力 | 扫码连接当前 `sessionId`，实时查看新消息并发送简单指令 |
| 中期 | 完整会话控制 | 展示 Markdown、Thinking、Tool，支持审批、回答、取消和补充指令 |
| 中期 | 移动端多 Session | 安全保存多个已扫描 Session，在列表与单个会话详情间切换 |
| 新增 | CLI 多 Session 管理 | 已配对手机可新建独立 Session；同一 CLI 进程内的旧 Session 继续运行，多个 Session 各自隔离 |
| 中期 | 宿主复用 | 公共 Remote Server 保持单 Session 组件；Standalone CLI 另设多 Session 管理层 |
| 后期 | 原生体验 | 支持原生扫码、安全存储、语音输入、生命周期恢复和系统通知 |
| 后期 | 三端覆盖 | iOS / Android 先行，HarmonyOS NEXT 独立开发 |
| 后期 | 多机器与离线通知 | 通过多个配对记录在可互通网络内切换 Session；WhaleTerm 经 edo HTTPS 触发手机离线系统通知 |

当前 iOS 体验反馈将列表、详情和配对页的连贯转场提前到 C2-D 真机门禁之前完成；真机需确认切换方向、滚动位置、快速往返和系统“减少动态效果”。

本轮移动端体验要求：详情状态/重连固定在标题栏，左边缘右滑返回首页；首页新增“设置”入口，设置页按 PC 稳定编码分组查看及移除本地配对。旧配对兼容连接地址分组；删除不影响 PC 会话。

C2-C 体验修订：详情抽屉缩短动画并提高面板位置；设置首页为通用列表，PC 管理为下一层且只列机器及连接状态，首页会话按 PC 和工作目录分组；新增配对入口只保留首页。新配对可携带机器名，旧配对继续按地址兼容；连接状态是本机已配对会话状态汇总，不是 PC 网络探测。

## 三、核心流程

```mermaid
flowchart LR
    A["Session Host 创建或恢复会话"] --> B["取得真实 sessionId"]
    B --> C["启动单 Session Remote Server 并显示二维码"]
    C --> D["手机扫码并认证"]
    D --> E["保存或更新配对记录"]
    E --> F["进入会话并订阅 sessionId Channel"]
    F --> G["同步当前状态"]
    G <-->|"首条或后续消息与操作"| H["控制同一会话"]
```

二维码包含手机可访问的 Remote Server 地址、`sessionId` 和临时配对凭证。产品使用 LAN/VPN 可达的直连地址；已取消公网 Relay 地址目标。手机不读取扫码前的完整对话，只接收当前任务状态、待处理事项和连接后的新消息。

## 四、总体方案

```mermaid
flowchart LR
    H["Session Host<br/>CLI / WhaleTerm"] --> SC["Session Controller / 宿主队列"]
    SC <-->|"生命周期事件"| SDK["claude-agent-sdk-go"]
    SDK <-->|"进程与 stdio"| A["Claude"]
    SC -->|"发布事件"| CH["Session Channel<br/>sessionId"]
    M["手机端 App 级多 Session 管理"] <-->|"每个配对 Session 一条独立 WebSocket"| W["单 Session Remote Server"]
    W -->|"订阅 / 操作"| CH
    CH -->|"会话事件"| W
    CH -->|"转交操作"| SC
```

该图表示单个 Session 的内部链路；Standalone CLI 多 Session 时由 CLI Manager 并行持有多套 Host/Controller/Channel，详见新增设计。

- 每个活跃 Claude Session 只有一个 Session Host 和一个 SDK Client；
- Standalone CLI 新增进程内多 Session 管理；每个 Session 仍有独立 Host、SDK Client、Controller、输入队列、Channel 和配对凭证，手机新建使用 CLI 固定的工作目录；设计见 `docs/specs/2026-09-23-standalone-cli-multi-session-design.md`；
- WhaleTerm 后续只暴露自身已持有的一个 Session，不启动额外 CLI 或第二个 SDK Client；
- `github.com/tea4go/claude-agent-sdk-go` 负责启动 Claude、接收事件和执行控制；
- Claude 的完整上下文和所有操作始终留在 PC；手机只展示 PC 推送的数据并回传操作；
- PC 与手机的输入统一进入 Session Controller 或宿主单一队列，避免并发写入；
- 每个 `sessionId` 对应一个 Session Channel；手机认证后显式订阅该 Channel；
- Session Controller 向 Channel 发布事件，Channel 将手机操作转回 Controller；
- Channel 只负责路由，不保存完整会话，也不运行 Claude；
- WebSocket 是网络传输协议，不使用操作系统 Pipe 连接手机；
- 移动端可保存多个独立配对记录；App 前台生命周期内分别连接和同步全部有效配对 Session，一次只展示一个 Session 详情；
- 手机默认先连接 VPN，再通过 WebSocket 直连 PC；不开发局域网发现或 NAT 穿透；
- 已取消公司内网真实会话的公网 Relay；HTTPS 离线通知是独立链路，不转发会话实时消息或命令。

## 五、首期范围

### 5.1 Standalone CLI

- 简单行输入与流式输出，不复刻 Claude Code 完整终端 UI；
- 通过 SDK 创建并托管一个 Claude 会话；
- 新会话生成 UUID 并通过 Claude CLI `--session-id` 预分配真实 `sessionId`，恢复会话使用已有 ID；SDK Connect 成功后、首个 Turn 前显示二维码和连接信息；
- 统一处理终端输入、手机输入和 Claude 事件；
- 支持主动停止服务，并使当前配对凭证失效。

### 5.2 移动端 Web

- 浏览器优先，先验证通信闭环；
- 扫码或输入配对链接；
- 展示连接状态、当前任务状态和扫码后的文本消息；
- 发送简单文本消息；
- 页面刷新后可重新连接并获取当前状态。

### 5.3 首期不做

- 全量历史会话与扫码前完整消息；
- 单进程多 Session、移动端持久多配对列表、多 PC 账号系统；
- 公网中转、后台推送和语音输入；
- 完整 Markdown、Tool UI、权限审批和复杂任务控制；
- Capacitor 真机功能和 HarmonyOS NEXT 业务实现。

## 六、技术选型

| 模块 | 技术 | 优势 | 阶段 |
| --- | --- | --- | :---: |
| CLI Service | Go | 适合进程、并发和跨平台 CLI | A1–A3 |
| Claude 托管 | `claude-agent-sdk-go` | 已验证可覆盖生命周期、流式事件、权限与管道日志 | A2 |
| 远程通信 | LAN/VPN + WebSocket + Session Channel | 按 `sessionId` 订阅和双向操作；A6 可显式使用 LAN 地址 | A4–A6 |
| 单 Session Remote Server | Go 公共组件 | 复用 Pairing、Channel 和 Transport，供 Standalone 与 WhaleTerm 使用 | B3 |
| 移动 Web | React + TypeScript + Zustand + antd-mobile + Vite | App 级多 Session 状态可精确订阅，移动端组件成熟，浏览器调试方便 | A5 / D66 |
| iOS / Android | Capacitor | 复用 Web UI，并接入扫码、语音和推送 | C |
| HarmonyOS NEXT | ArkTS + ArkUI 独立开发 | 符合 HarmonyOS NEXT 原生体系 | D |
| 离线通知 | WhaleTerm → edo HTTPS → 极光等推送平台 | App 后台/退出后显示最小系统提醒；点击时按手机与 PC 网络互通处理 | E3 |

## 七、App 研发范围

```mermaid
flowchart LR
    A["前期<br/>扫码、文本收发"] --> B["中期<br/>Markdown、Tool、审批与控制"]
    B --> C["后期<br/>语音、系统通知与生命周期"]
```

iOS / Android 共用 React Web UI 和协议层，通过 Capacitor 接入系统能力；原生 App 使用系统安全存储保存多个已扫描 Session 的未过期 Pair Token，并在 App 前台生命周期内分别维护全部有效配对 Session 的连接与内存状态。列表和详情只是状态视图，进入或退出详情不控制连接生命周期。HarmonyOS NEXT 独立开发并使用等价安全存储与多连接状态容器，但必须复用同一套三端共用契约（通信协议、状态模型、配对负载、验收用例，见总体设计 §8.1）：所有规划在生效前已按「HarmonyOS NEXT 可独立实现」校验，协议与状态变更时必须重新核对三端可实现性。

## 八、开发目录规划

```text
claude-mobile-remote/
├── cmd/                       # CLI 入口
├── internal/
│   ├── claude/                # SDK 适配与 Claude 生命周期
│   ├── session/               # 会话状态、输入串行化与事件发布
│   ├── channel/               # sessionId 订阅与消息路由
│   ├── transport/             # WebSocket、鉴权和协议
│   └── pairing/               # 二维码与临时凭证
├── apps/
│   ├── mobile/                # React + antd-mobile 共用 UI
│   │   ├── ios/               # C1 创建的 Capacitor iOS 工程
│   │   └── android/           # C1 创建的 Capacitor Android 工程
│   └── harmony/               # D1 创建的 ArkTS / ArkUI 工程
├── docs/
│   ├── specs/                 # 总体与分阶段设计
│   ├── plans/                 # 实施计划
│   └── testing/               # 测试方案与记录
├── AGENTS.md
├── CLAUDE.md
├── HANDOFF.md
└── DECISIONS.md
```

目录按阶段创建：A1 只创建 Go 与 React/Vite 公共骨架；C1 再在 `apps/mobile/` 下创建 Capacitor iOS / Android 工程；D1 创建 HarmonyOS NEXT 工程。

## 九、开发步骤

```mermaid
flowchart TD
    A["A6 跨机器浏览器"] --> B1["B1 消息与移动 UI"]
    B1 --> B2["B2 交互与取消"]
    B2 --> B3["B3 单 Session Remote Server"]
    A --> C1["C1 Capacitor 工程 / Web 接入 / 局域网放行"]
    B2 --> C2["C2 扫码 / 安全存储 / 真机 / VPN / 生命周期"]
    C1 --> C2
    B3 --> W["W1 WhaleTerm 接入"]
    C2 --> D["D HarmonyOS NEXT"]
    C2 --> E["E 发布与后续能力"]
```

### 9.1 里程碑 A：单会话最小闭环

| 子阶段 | 交付物 | 通过条件 |
| --- | --- | --- |
| A1 项目骨架 | Go CLI、React/Vite 与基础工程配置 | Go 与移动 Web 骨架可独立启动、构建和测试 |
| A2 SDK 托管 | 简单 CLI、真实 Claude 事件和 `sessionId` | SDK 最小用例通过 |
| A3 Session Core | Session/Turn 状态机、输入队列和 snapshot | 自动化测试通过 |
| A4 Channel 通信 | 鉴权、订阅、发布和命令回传 | 测试客户端闭环通过 |
| A5 Mobile Web | 连接、状态、文本展示和发送 | 本机浏览器通过 |
| A5.1 双端输入同步 | PC 与任意手机来源的输入正文同步到同一 Channel | 浏览器可按 request ID 正确展示并去重 |
| A5.2 首轮前配对 | 预分配真实 session ID、首轮前扫码、手机可发起首个 Turn | SDK 与浏览器闭环通过 |
| A6 跨机器浏览器联调 | Windows 机器只运行 Mobile Web，通过显式 LAN 地址控制机器 A 的 Claude | 跨机器首轮、同步、FIFO、鉴权和重连门禁通过 |

### 9.2 后续里程碑

| 里程碑 | 子阶段 |
| --- | --- |
| B 完整会话控制 | B1 消息渲染与已配对 Session 列表；B2 结构化 Thinking/Tool 展示、工具审批、AskUserQuestion 与取消；B3 单 Session Remote Server 组件化 |
| C iOS / Android | C1 Capacitor 工程、Web 接入与局域网明文放行；C2 扫码、安全存储、多配对列表、两端真机、VPN 与生命周期；C3 语音和通知 |
| W WhaleTerm | W1 为 WhaleTerm 持有的 Claude Session 分别启动独立的进程内 Remote Server，不跨 Session 路由或创建第二个 SDK Client |
| D HarmonyOS NEXT | D1 工程与协议；D2 功能迁移；D3 真机、在线本地通知与发布验证；E3 再验离线推送接收 |
| E 发布与后续能力 | E1 安全与兼容验收；E2 签名与上架；E3 WhaleTerm→edo HTTPS 离线通知与三端送达验证 |

每次只展开当前子阶段的实施计划；直接依赖的门禁未通过，不进入该子阶段。C1 在 A6 后可与 B 并行，C2 依赖 C1 与 B2，W1 依赖 B3。

2026-10-21 执行顺序：C 阶段优先完成 iOS，由 AI 直接实施并完成本机验证，用户统一进行最后真机验收；Android 与 HarmonyOS NEXT 原生同步在 iOS 验收后进行。C3 iOS 语音识别生成可编辑草稿，经既有文本输入链路手动发送；系统提醒针对已收到的实时事件，默认隐藏会话正文。系统挂起/关闭后的离线推送需要独立服务与平台配置，当前不承诺送达。详细范围见 `docs/specs/2026-10-21-C3-ios-voice-notifications-design.md`，验收见 `docs/testing/2026-10-21-C3-ios-result.md`。

Standalone CLI 单进程多 Session 已按 D68–D71 确认并进入实现与验证；公网 Relay 按 D100 取消，离线系统推送列入 E3，云端多机器管理不在当前范围。

### 9.3 新增子阶段：Standalone CLI 多 Session

- 已配对移动端可在启动时固定的 CLI 工作目录创建全新 Claude Session，不影响已有 Session 运行；
- CLI 在同一进程内维护多个相互隔离的 Session，移动端能分别连接、查看和控制自身已配对的 Session；
- 每个活跃 Session 只有一个 Host/SDK Client，同 Session 多入口输入仍走单一队列；凭证不得跨 Session 授权；
- 任一有效已订阅 Session 凭证可请求创建；默认四个活跃会话上限，已停止会话不计入；停止后保留配对与终态入口。按共用协议在 Go、移动端和真机门禁验证。

### 9.4 移动端项目分组与会话辨认

- 已配对的 Standalone CLI 与 WhaleTerm Claude 会话均按实际工作目录 `cwd` 分组；组与组内会话按最近有意义活动从近到远排列，重连与流式增量不作为活动时间。
- 会话主标题优先使用手动名称，否则取宿主观察到的首条非空用户输入首行并保持稳定；无可用输入时用新会话/创建时间回退。列表显示最近可见内容、状态、未读和最近活动时间，返回列表可定位刚查看的会话。
- React/Capacitor 列表使用 antd-mobile `List`；HarmonyOS NEXT 实现等价列表。目录及展示信息只能在配对鉴权后返回，不新增服务器端全量 Session 列表；设计和计划见 `docs/specs/2026-09-23-mobile-project-session-list-design.md` 与同日实施计划。

## 十、首期验收标准

- Standalone CLI 可通过 SDK 启动并结束一个 Claude 会话；
- 新会话可预分配真实 `sessionId`，恢复会话可复用已有 ID，并在首个 Turn 前生成有效二维码；
- PC 或已配对手机均可发送第一条真实消息来启动 Claude 会话；
- Windows 机器 B 只运行 Mobile Web，即可通过显式 LAN 地址完成鉴权并连接机器 A；
- Claude 新消息可实时显示在机器 A 和机器 B 的浏览器；
- PC、机器 B 及多个浏览器均可发送消息，且不会重复或并发写乱；
- 客户端连接后不返回扫码前的完整历史；
- 页面刷新或短暂断线后可恢复当前状态；
- 错误凭证无法获得会话数据，凭证不写入日志和文档。

手机、VPN、原生扫码、安全存储和移动生命周期不属于 A6 通过结论，在 C2 使用真机验收。

## 十一、主要风险

| 风险 | 影响 | 控制方式 |
| --- | --- | --- |
| 双端输入并发 | 消息重复或顺序错误 | 所有输入由 Session Controller 串行处理 |
| iOS / Android 生命周期 | 后台连接中断 | 原生阶段补状态恢复和系统通知 |
| 配对凭证泄露或本地文件泄露 | 未过期 Token 被滥用 | Pair Token 仍按 `sessionId` 精确绑定并在服务端校验；PC 侧 pairing 文件仅当前用户可读写，过期后失效并在下次启动时清理，需提前失效时删除该文件；原生端使用系统安全存储，浏览器不写 localStorage |
| HarmonyOS NEXT 成本 | 独立开发、调试和上架周期长 | 后置实施并复用统一协议与验收用例 |
| WebView 套壳兼容（C1） | 明文 WebSocket 被 iOS ATS / Android cleartext 策略拦截，壳子只能显示空布局 | C1 只放行局域网明文（D44）：iOS Info.plist 使用 `NSAllowsLocalNetworking` 并提供 `NSLocalNetworkUsageDescription`（iOS 14+ 本地网络权限），Android 使用 cleartext 放行；不使用 `NSAllowsArbitraryLoads`，不放行公网明文；移动 Web 路由自 A5 起约束为 hash / 内存路由，规避自定义 scheme 路径解析问题 |
| 共用契约被单端污染 | 前两端收尾后 HarmonyOS NEXT 无法实现，被迫换方案 | 协议与状态变更强制核对三端可实现性（硬约束 11 / 设计 §8.1），核对结论记入 DECISIONS |
| 离线通知接口泄漏敏感内容 | edo 或第三方平台接触不必要的会话数据 | 仅发送固定事件类别和最小不透明路由/去重标识，不发送 Pair Token、正文、工具参数或 Claude 上下文；凭证由 edo 保管 |

### 移动端附件补全（2026-10-21）

图片、拍照与文件必须真正传到已配对 PC；支持预览、追加/移除、仅附件发送及文字组合。单次最多 4 项，每项 4 MiB，总计 8 MiB。服务端确认受理后清空，拒绝或结果未知时保留当前页面草稿，不自动重发。附件在 PC 私有临时缓存中保存，通过原输入队列交给 Claude 按已有工具权限读取；满 7 天在后续上传时清理，不属于手机离线历史。iOS 优先；真机拍照、授权拒绝与实际模型读取需用户验收。契约见 `docs/specs/2026-10-21-mobile-attachments-design.md`。

### iOS 人工测试反馈（2026-10-21）

C-ios-result.md 指定：消息内图片预览、上传不断线、工具结果正文、限高滚动抽屉、运行中停止替换发送及加载指示、PC/项目/会话分层和系统机器名。新增极光 JPush 的 APNs 系统通知，替代仅在线本地提醒作为后台/退出后的实现目标；保留本地提醒作为未配置时的有限降级。协议 v4 对工具结果下发最多 16 KiB 文本并标明截断；v2/v3 兼容。D100 将离线通知改为 WhaleTerm→edo HTTPS→推送平台，AppKey、APNs 签名/极光配置与实际送达仍需真机验收；点击后按手机与 PC 网络互通处理。

### 10-22 iOS 反馈补充

按 1→2→3→5→4 修复远程关闭、首轮 ready、交叉会话 loading、列表平铺及扩大触点/机器名 UTF-8/隐藏 PC 编码，最后完成无数据库原生文件缓存。原生端允许跨重启保留已收到的有限展示消息和列表元数据（D84），不恢复执行态，不提供扫码前全量历史；浏览器仍仅内存。详见 `docs/specs/2026-10-22-ios-cache-design.md`。

目录 + 在可用连接上创建；无连接时进入配对并在保存前验证 PC 身份与完整工作目录，不匹配或无法验证时 Toast 提示且不保存。普通新增配对不附加此限制；详见 D113。

会话详情不提供新建会话入口，目录内新建统一从列表目录 + 发起；底部新会话仍用于新增配对（D114）。

### iOS 验收后 Android 同步

用户于 2026-10-22 确认 iOS 验证完毕并要求全部同步 Android。共用功能及 Android 原生语音草稿、在线本地通知和点击定位、受限私有 JSON 缓存纳入本轮；无数据库、不扩大历史协议，极光仍暂停。Android 自动化和模拟器验证与物理真机验收分别记录，Harmony 后续同步。见 D85 和 Android 同步设计。

### HarmonyOS 同步当前 iOS / Android

用户于 2026-10-22 确认完整同步现有协议、附件、列表/交互、扫码与安全存储、前后台多 Session、语音草稿、本地通知点击和无数据库受限缓存。采用 ArkTS/ArkUI 独立实现，沿用 D84 限额与 D83 暂停离线推送的范围；工程编译及真机门禁独立验收。见 D86、`docs/specs/2026-10-22-harmony-parity-design.md` 与对应验证记录。

### 10-26 iOS 网络连接反馈

首次扫码须完成 WebSocket 认证、订阅及有效快照后保存配对并进入详情；失败留在配对页，显示阶段与可操作提示。建连 8 秒、认证/订阅各 4 秒，单次尝试含降级总计最多 15 秒；命令受理超时保留结果未知，Claude Turn/审批不受此期限影响。配对页和设置提供仅进程内有界脱敏诊断。PC 展示已认证且订阅成功的在线连接数和连接记录，支持选择手机可达的本机网卡地址；无设备 ID 时不承诺物理设备去重。原主副网路由和 iOS 权限仍需真机核验，iOS 通过后同步 Android/Harmony。见 D89 与网络修复设计。

> 2026-10-26 后续修订：移动端调试采用Capacitor平台工具，取消自建网络诊断面板；保留扫码目标地址、连接阶段及失败提示。见D90。

### 应用内调试（2026-10-26后续确认）

开发/Release提供设置开关及全局悬浮日志入口，展示最近有界内存动作、连接阶段/耗时/目标、异常类别，支持清空/复制/导出；禁止凭证和消息正文。保留Safari远程检查，见D92。


2026-10-26 会话观测补充：移动端接收当前轮次实时阶段（思考、生成、工具/子任务、压缩、请求与重试）、服务器开始时间及已知/估算输出token，等待审批优先展示，断线隐藏实时指示，完成后停止计时。WhaleTerm会话异常按固定类别及HTTP码/重试数/等待时长同步到已有调试面板，附脱敏PC地址和进程内连接编号；不收集后台原始错误、正文、凭证或Session ID。协议v5保留v2–v4兼容；详见2026-10-26-session-progress-design.md。

2026-10-26 调试/配对体验修订：调试默认开启，入口位于右侧中下方并避让输入；二维码与连接记录分视图，在线数量不等价于配对设备数量。日志仍有界且只在内存中保留，设置可关闭。

2026-11-04 调试修订（D116）：入口默认隐藏，关闭时继续在内存记录最近 200 条脱敏日志；开启后可查看关闭期间的记录。右侧图标放大且不显示文字，三端按既定顺序同步。

2026-11-04 偏好修订（D117）：原生端记住电脑筛选和调试开关，首次分别默认全部和关闭；保存的电脑不存在时回退全部。电脑筛选抽屉限高滚动并随内容收缩，全部电脑仅从抽屉切换。调试日志不跨进程保存。

后续修订：首次无已保存电脑选择或所选电脑删除后，仅一台电脑默认选中该电脑，多台或没有电脑时选全部；主动选择全部应持久化。目录二维码弹窗支持地址选择及手动刷新，以应对网络切换。


2026-10-26连接存活反馈：前台空闲也应检测双向WebSocket链路，新版两端通过v6应用心跳约15秒内发现静默断网，offline立即更新，恢复前台复查；不删除配对、不自动重发待受理操作。旧宿主兼容与后台暂停限制需真实说明。


### WhaleTerm 同目录远程新建（2026-11-02，最高优先级）

2026-11-04 修订：每个目录最多 16 个已开启远程控制的会话（包括源会话和待配对会话）；关闭远程控制后释放名额，PC 会话记录继续保留。达到上限沿用已有错误提示。详见 D115。

WhaleTerm Claude 列表目录可启动远程 CLI 配对入口，扫码认证/订阅成功后才将 WhaleTerm 持有的新会话加入 PC 列表；手机 + 可继续在相同 cwd 新建。新会话在 PC 本地会话列表可见，原会话持续运行，各自独立 Host/SDK Client/FIFO/凭证。实现复用现有 create_session 契约，公共 Server 保持单 Session；本修订替代上文 WhaleTerm 仅暴露已有会话的局部限制。见 D108 及同日设计/计划。

### 新版移动端 UI（2026-11-03）

用户已确认按六张参考图改造：列表按 PC、项目和会话分层；底部“新会话”进入新增配对，目录右侧 + 在该已配对项目中新建。设置、连接、详情、输入区和步骤抽屉按新版视觉改造，保留既有连接、审批、附件、语音、通知和安全能力；没有的图标先预留空白，由用户后续提供。iOS 先实施并验收，随后 Android 适配验收和 Harmony ArkUI 同步；跨端共享状态与协议仍按总体设计 §8.1 约束。方案见 `docs/specs/2026-11-03-mobile-ui-redesign.md`，决策见 D111。

### 新版 UI iPhone 验收修订（2026-11-04）

目录行可折叠会话；PC 区域提供全部或指定已配对电脑的本地筛选。筛选指定电脑时，新增配对属于其他电脑则切换至新配对所属电脑。其余视觉及交互修订见 `docs/testing/2026-11-04-mobile-ui2-ui3-result.md`；iOS 复验后再同步 Android 和 Harmony。

### WhaleTerm 双向队列（2026-11-09）

PC 和手机使用 WhaleTerm 宿主同一份等待队列，入队、取消、引导及自动出队双向同步，PC 编辑取回和排序同步至手机。React 输入卡左下方 permission 右侧仅在支持宿主且队列非空时显示入口，提供顺序、来源、预览、取消和引导。异常 Toast 提示，断线禁用操作，重连恢复权威快照；Standalone 保持现状，Harmony 独立入口后续同步。协议沿用 v8，详见 D120 与队列设计补充。

## IP 快速配对（2026-11-12，D123）

保留原配对方式，新增手机输入 PC IP、PC 显示六位验证码、手机验证后接入目标会话。WhaleTerm 首个 Remote 成功启动后监听进程内 7330，最后一个关闭后停止；退出重启不自动恢复。当前选中会话已开启 Remote 时默认选择，否则 PC 弹窗选择运行目标（含待配对草稿）。不向手机开放全量会话列表，仍按会话精确授权。设计见 `docs/specs/2026-11-12-ip-quick-pairing-design.md`。

### 配对首页与会话列表（2026-11-19）

iOS 常规启动进入配对首页，系统通知可直接进入目标会话。首页显示应用图标、设置和唯一的构建信息底栏，其余页面右上角可返回首页。用户可从首页按电脑进入会话列表。列表用两行展示会话，连接圆点和轮次状态分别表达，目录行支持中间省略全路径及使用加号新建会话。凭证仅展示首五位和末四位，中间以三个星号遮盖，过短凭证完全遮盖。iOS 验收后同步 Android 与 HarmonyOS。见 D132 及 11-19 需求和标注图。

### PC 权威会话展示时间线（2026-12-01）

状态：用户要求暂停并回退本轮实现，以下为讨论范围，并非现有能力。

D141 更新会话详情恢复范围。连接新版宿主后，手机加载当前授权 Session 的最近展示页，可按需翻阅 PC 上较早的桌面可见记录。重连补齐或重新加载展示窗口，校正缓存中的内容、位置和归属。原生离线展示受单会话和全局限额约束，工具详情及图片按需加载。验收比较 PC、持续在线、后台重连与清空缓存后的展示顺序。

### Standalone PC 任意目录新建（2026-12-07）

已配对的手机可从最近目录新建，也可浏览 Standalone PC 上 CLI 有权限访问的目录，从无会话历史的目录新建。目录选择提供主目录、上一级、当前路径、子目录和绝对路径跳转。iOS 优先验收。见 D149。
