# remote-cli

`remote-cli` 是一个轻量级、自托管、跨平台的 **Claude Code PC 端无头远程服务命令行工具**。

它在你的开发机后台运行，通过 Claude Agent SDK 托管本地 Claude 会话，让 **ccPocket**（iOS / Android / HarmonyOS）通过 LAN / VPN 直连安全地查看历史会话、新建或续聊会话、审批权限与回答交互问题。

## 快速开始

### 1. 安装

**macOS / Linux（从源码一键安装）**
```bash
./scripts/install.sh --from-source
```

**macOS / Linux（从 GitHub Release 安装）**
```bash
curl -fsSL https://raw.githubusercontent.com/tea4go/claude-mobile-remote/main/scripts/install.sh | bash
```

**Windows (PowerShell)**
```powershell
irm https://raw.githubusercontent.com/tea4go/claude-mobile-remote/main/scripts/install.ps1 | iex
```

### 2. 环境诊断
```bash
remote-cli doctor
```

### 3. 启动服务并配对

**方式一：手动后台运行（推荐，不注册开机自启，随开随停）**
```bash
remote-cli start
remote-cli pair
# 不用时随时停止：
remote-cli stop
```

**方式二：前台临时运行（零常驻，关掉即退出）**
```bash
remote-cli serve
```

**方式三（可选）：注册为开机自启系统服务**
```bash
# macOS launchd / Linux systemd --user / Windows 计划任务
remote-cli service install
remote-cli pair

# 随时卸载：
remote-cli service uninstall
```

## 常用命令

| 命令 | 说明 |
|---|---|
| `remote-cli service install` | 注册为系统级开机自启后台服务并启动 |
| `remote-cli service status` | 查看系统服务注册状态与实时运行态 |
| `remote-cli service uninstall` | 停止并卸载系统服务 |
| `remote-cli start` / `stop` / `restart` | 临时后台启停服务 |
| `remote-cli serve` | 前台启动服务（兼容旧命令 `pc`） |
| `remote-cli pair [--no-qr] [--json]` | 向运行中的服务申请新配对二维码与 8 位码 |
| `remote-cli status [--json]` | 查看 PID、在线设备、累计配对与活跃会话 |
| `remote-cli sessions [--dir <path>] [--json]` | 查看本机 Claude 会话目录与实时运行态 |
| `remote-cli logs [-n 100] [-f]` | 查看或跟踪后台服务日志 |
| `remote-cli doctor` | 诊断 Claude CLI、会话目录、网络与端口 |
| `remote-cli config [show\|path\|init\|set <k> <v>]` | 管理持久化配置（`listen`、`advertiseHost`、`relayUrl`、`permissionMode`、`model`、`maxTurns`） |
| `remote-cli version` | 打印当前版本号 |

## 配置示例

```bash
remote-cli config init
remote-cli config set listen 0.0.0.0:8766
remote-cli config set advertiseHost 10.0.0.2
remote-cli config set permissionMode default
remote-cli config show
```

### 常用启动参数（`serve` / `start` / `service install`）

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--listen` | `0.0.0.0:8766` | WebSocket 监听地址（未传时优先读取 `config.json`） |
| `--advertise-host` | 自动检测 VPN/LAN IPv4 | 写入二维码供手机直连的本机 IPv4 地址 |
| `--config` | 默认配置路径 | 指定自定义 `config.json` 文件路径 |
| `--permission-mode` | 空 | 新建/恢复会话的默认权限模式（`default`\|`acceptEdits`\|`plan`\|`bypassPermissions`） |
| `--model` | 空 | 新建/恢复会话的默认 Claude 模型 |
| `--max-turns` | `0` | 单次连接允许的最大 Turn 数 |
| `--no-qr` | `false` | 仅打印连接地址与 8 位配对码，不渲染二维码字符画（仅 `serve`/`pair`） |
| `--relay` | 空 | 预留：Relay 公网转发地址（`ws://` 或 `wss://`，当前版本仅保留接口） |

## 数据文件与安全说明

所有状态文件默认保存在系统用户配置目录的 `claude-mobile-remote/pc-remote/` 下（可通过环境变量 `CMR_CONFIG_DIR` 覆盖根目录）：

- `config.json`（`0600`）：持久化默认启动配置
- `pairing-key`（`0600`）：32 字节随机密钥，用于无状态 HMAC-SHA256 校验手机令牌；服务端不保存设备清单，删除该文件将使全部已配对设备失效
- `runtime.json`（`0600`）：当前运行实例的本地回环控制端口（`127.0.0.1`）与随机 Bearer Token，服务退出时自动删除
- `remote-cli.log`（`0600`）：后台服务日志，不记录配对码或设备令牌

## 常见问题

- **启动时报 `bind: address already in use`**：说明已有 `remote-cli` 在后台或系统服务中占用端口。先执行 `remote-cli status` 查看 PID；如之前注册过开机自启，执行 `remote-cli service uninstall` 停止并卸载，否则执行 `remote-cli stop`。
- **手机无法连接 PC**：先执行 `remote-cli doctor` 检查自动检测到的 IPv4 是否与手机在同一局域网或 VPN 网段，必要时通过 `--advertise-host <VPN_IP>` 或 `remote-cli config set advertiseHost <VPN_IP>` 指定。
- **macOS `launchd` 下找不到 `claude` 命令**：`remote-cli service install` 会自动把安装时的 `PATH` 写入 plist；如升级 Node/nvm 路径，重新执行一次 `remote-cli service install` 即可刷新。

## 传输与路线图

- **当前版本**：LAN / VPN 直连 WebSocket（`directPCTransport`），无状态 HMAC 令牌鉴权，支持历史会话延迟连接恢复续聊、目录浏览新建、改名/删除与 6 位手动 IP 配对。
- **预留扩展**：`--relay` 与配置项 `relayUrl` 已预留 `pcTransport` 扩展口子，后续可直接接入端到端加密 Relay 公网转发而无需变更 CLI 运维命令与会话托管层。
