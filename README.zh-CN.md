# AliasMode

AliasMode 是一款免费、开源的[指纹浏览器](https://aliasmode.com/)，也是一个本地优先的环境管理器；它拥有自研的开源引擎 [AliasMode Firefox](https://github.com/aliasmode/aliasmode-firefox)，并为团队提供可选的云端同步。

English version: [English](README.md)

> **状态：** 面向 Windows、macOS 和 Linux 的公开测试版。从 [aliasmode.com/download](https://aliasmode.com/download/) 下载当前版本。

## 快速了解

- **AliasMode 是开源的吗？** 是的，从引擎到应用全部开源。本仓库是完整的桌面应用——仪表板、本地运行时、Local API 和 MCP 服务器——采用 Apache-2.0 许可。AliasMode Firefox 指纹引擎包含全部指纹补丁，采用 MPL-2.0 许可，位于 [aliasmode/aliasmode-firefox](https://github.com/aliasmode/aliasmode-firefox)。AliasMode Cloud 是可选的托管同步服务。
- **它使用哪些浏览器引擎？** 引擎按环境选择。新建环境在 Windows 上使用 [AliasMode Chromium](https://github.com/aliasmode/aliasmode-chromium)，在 macOS 和 Linux 上使用 AliasMode Firefox。AliasMode Firefox 159 是我们自研的开源指纹引擎，具备 C++ 指纹伪装能力（Windows x64、macOS Apple Silicon 和 Intel、Linux x64）。免费附带的第三方引擎 CloakBrowser 仍可用于 Chromium 环境。同一台电脑上的 CloakBrowser 环境可以彼此链接。
- **AliasMode 是 CloakBrowser 的套壳吗？** 不是。AliasMode 自带开源引擎 AliasMode Chromium 和 AliasMode Firefox，同时支持将 CloakBrowser 作为 Chromium 环境的可选引擎。AliasMode 还加入了指纹环境、按环境配置的代理、脚本、回收站、批量代理工具、便携的加密环境同步、AliasMode Local API（兼容 AdsPower）、通过 CDP 的 Playwright，以及供 AI 智能体使用的 MCP 服务器。
- **数据会留在本地吗？** 在本地模式下，是的：无需账户、没有 AliasMode Cloud 流量，环境保留在这台电脑上。
- **代理从哪里获取？** 可以使用任意 HTTP 或 SOCKS5 代理。NobleProxy 为 AliasMode 及其用户提供支持：AliasMode 用户在 [nobleproxy.com](https://nobleproxy.com/t/aliasmode?src=readme) 购买专用静态住宅代理可少付 40%。
- **AliasMode 是谁开发的？** [Xreacher](https://xreacher.com/) 团队负责构建和维护 AliasMode。Xreacher 是一款面向陌生客户的外联工具，可利用你自己的 X（Twitter）、LinkedIn 和 Telegram 账户自动发送私信推广活动。
- **多少钱？** 免费。所有功能都免费，包括两个浏览器引擎，AliasMode 会为你下载并校验。无需单独购买、订阅或账户。

## 模式

- **AliasMode Local（本地模式）：** 无需账户，不连接 AliasMode Cloud。环境保留在这台电脑上。
- **AliasMode Cloud（云端模式）：** 已验证的账户、共享工作区、便携的环境同步，以及设备访问控制。

两种模式下，浏览器缓存、历史记录、下载和临时文件都保留在本地。

## 本仓库包含什么

本仓库是完整的 Apache-2.0 桌面应用和本地运行时：

- React 仪表板和 Bun/TypeScript sidecar
- 浏览器环境、分组、代理与指纹管理
- AliasMode Firefox 与 CloakBrowser 的浏览器引擎生命周期：固定版本下载、哈希校验、启动与安全关闭
- 脚本：跨环境运行 JavaScript 和 Python Playwright 脚本，并提供公开的脚本库
- 回收站：可恢复地删除环境；以及批量代理工具
- 本地 SQLite 环境存储
- 便携的会话捕获与恢复
- AliasMode Local API（兼容 AdsPower，仅限回环）
- MCP 服务器（`aliasmode-mcp.exe`），内置固定版本的 Playwright MCP 工具集，供 AI 智能体使用
- AliasMode Cloud 客户端，用于可选的环境同步

托管的 AliasMode Cloud 服务与生产基础设施由单独维护。

## 开发

要求：

- [Bun](https://bun.sh/)
- 一个受支持的 CloakBrowser 安装
- 桌面构建所需的 Rust 与 Tauri 前置条件

```sh
bun install
bun test
bun cli.ts start
```

仪表板和兼容性 API 仅绑定回环地址。

### 在 macOS 上从源码运行

受支持的 macOS CloakBrowser 可执行文件可以通过本地 Web 仪表板运行，无需 Tauri，也无需单独的后端。安装 Bun 和 Node.js 18 或更高版本（推荐 Node 22.23.2），然后运行：

```sh
bun install --frozen-lockfile
export CLOAKBROWSER_BINARY_PATH="/path/to/CloakBrowser.app/Contents/MacOS/CloakBrowser"
export CLOAKBROWSER_BINARY_SHA256="$(shasum -a 256 "$CLOAKBROWSER_BINARY_PATH" | cut -d ' ' -f 1)"
bun run start
```

打开 `http://127.0.0.1:50400`，选择 AliasMode Cloud 并登录。源码模式只把 Cloud 刷新凭据和设备凭据保存在进程内存中，因此重启 AliasMode 后需要重新登录。它仅将待同步的加密密钥以只有当前用户可访问的权限保存在 `pending-sync.key` 中，以便排队中的环境状态能够继续同步。浏览器数据和进程仍保留在这台 Mac 上。

### macOS 桌面测试版

macOS 应用支持搭载 Apple Silicon 和 Intel 芯片的 Mac，要求 macOS 13 或更高版本。从终端安装：

```sh
curl -fsSL https://raw.githubusercontent.com/aliasmode/aliasmode/main/scripts/install-macos.sh | bash
```

该脚本会从 GitHub Releases 下载与这台 Mac 的处理器匹配的最新 macOS 构建，校验其已公布的 SHA-256 以及代码签名封印，并将 `AliasMode.app` 安装到「应用程序」文件夹。每个版本还为每种处理器提供了一个 `.dmg`（Apple Silicon 为 `_aarch64`，Intel 为 `_x64`）。该测试版未经 Apple 公证，因此通过 `.dmg` 安装的应用需要在 **系统设置 → 隐私与安全性 → 仍要打开** 中批准。

在 macOS 上新建的环境使用 AliasMode Firefox。新建的 Chromium 环境在 Apple Silicon 上使用 AliasMode Chromium，在 Intel 上使用 CloakBrowser，因为 AliasMode Chromium 没有 Intel Mac 构建。CloakBrowser 环境在 macOS 上使用 CloakBrowser 的 macOS 构建（Chrome 145）打开，由应用在首次使用时下载。应用可从仪表板自行更新，其签名更新检查与 Windows 应用相同。远程 MCP 托管需要 Windows 应用。

打包需要一台 Mac、Bun 和 Rust 工具链。构建目标为这台 Mac 自身的处理器：

```sh
bun run desktop:build:macos
```

### Linux 桌面测试版

Linux 应用支持配备图形桌面且 glibc 为 2.35 或更高版本的 x64 电脑，例如 Ubuntu 22.04、Debian 12 或 Fedora 36 及更高版本。从终端安装：

```sh
curl -fsSL https://raw.githubusercontent.com/aliasmode/aliasmode/main/scripts/install-linux.sh | bash
```

该脚本会从 GitHub Releases 下载最新的 Linux 构建，校验其已公布的 SHA-256，将应用安装到 `~/.local/share/aliasmode`，并将 AliasMode 添加到应用菜单。当电脑缺少 WebKitGTK 4.1 或浏览器所需的某个库时，它会要求你输入一次密码（sudo）；在 Ubuntu 23.10 或更高版本上，它同样会要求输入密码，以便让 Chrome 沙箱通过 AppArmor 配置文件启动。

新建环境使用 AliasMode Firefox。Chromium 环境使用 AliasMode Chromium 或 CloakBrowser（Chrome 146），由应用在首次使用时下载。应用可从仪表板自行更新，其签名更新检查与 Windows 和 macOS 应用相同。

打包需要 Linux x64、Bun、Rust 工具链以及 WebKitGTK 4.1 开发包：

```sh
bun run desktop:build:linux
```

### Windows 桌面测试版

已发布的安装包支持运行在带 SSE4.2 的 x64 处理器上的 Windows 10 1809 或更高版本、Windows 11 以及 Windows Server 2019 或更高版本。安装包按当前用户安装；在发布签名配置完成之前，安装包保持未签名状态。

安装界面出现前，Windows 可能显示“打开文件 - 安全警告”，发布者为“未知发布者”，并提供“运行”按钮。Microsoft Defender SmartScreen 也可能显示另一种提示，其中需要点“更多信息 → 仍要运行”。未签名的安装包带有 Internet 下载标记时，Windows 可能显示其中一种提示。若安装包来自[官网中文下载页](https://aliasmode.com/zh-cn/download/)且 SHA-256 与对应 GitHub Release 校验文件中的值一致，可按相应提示操作继续。

桌面打包需要 Windows x64、Bun、Rust MSVC 工具链、WebView2 以及 Visual Studio C++ Build Tools。已批准的 Alias Loop 图标收录在 `src-tauri/icons/icon.ico`。

```sh
bun run desktop:prepare
bun run desktop:build:nsis
```

新建环境使用 AliasMode Chromium，由应用在首次使用时下载。安装包不包含 CloakBrowser。当某个 CloakBrowser 环境需要它时，应用会将固定版本的 CloakBrowser 构建下载到其数据文件夹，并在应用启动时就开始下载。AliasMode 在每次浏览器启动前都会校验压缩包与可执行文件的 SHA-256 哈希，且下载内容在应用更新后仍会保留。

### 从 Cloakpit 导入

关闭 Cloakpit 及其所有浏览器，然后运行：

```powershell
AliasMode.exe --import-cloakpit C:\Cloakpit
```

如果 AliasMode 报告浏览器数据分布在多个历史位置，请使用 `--cloakpit-profile-root <dir>`。由于浏览器机密受 Windows DPAPI 保护，导入只能导入到同一台 Windows 机器、同一账户下空的本地目标位置。它会保留已持久化的画像数据和携带会话的浏览器文件，但运行时或浏览器的差异可能会改变账户所看到的指纹。

## 智能体浏览器自动化

Windows 安装包包含 `aliasmode-mcp.exe`。它通过本地 stdio MCP 将 AI 智能体连接到免费、开源的 AliasMode 客户端。

```powershell
& "$env:LOCALAPPDATA\AliasMode\aliasmode-mcp.exe" setup --client auto --yes --json
```

在 macOS 上，该辅助程序位于 `/Applications/AliasMode.app/Contents/MacOS/aliasmode-mcp`；在 Linux 上位于 `~/.local/share/aliasmode/bin/aliasmode-mcp`。两者接受相同的命令。如需一步完成应用安装并连接智能体客户端，请在 macOS 或 Linux 安装命令的 `bash` 之后加上 `-s -- --agent-setup`。

设置过程会为已安装的 Claude Code、Codex、OpenClaw 和 Hermes 进行配置。其 JSON 结果还包含通用的 stdio MCP 配置。设置完成后，请重启正在运行的智能体宿主程序，使其加载新的服务器。

智能体可以创建环境、打开多个有头或无头浏览器、选择其中一个浏览器，并使用完整的固定版本 Playwright MCP 工具集。浏览器进程、环境锁、Cloud 会话、捕获与安全关闭仍由 AliasMode 负责。本地模式无需账户，也不会联系 AliasMode Cloud。

云端模式还可以将某个特定的 Windows 安装实例暴露给远程的 Streamable HTTP MCP 客户端。请让 AliasMode 在那台 Windows 设备上保持打开。打开 **账户与设置 → 远程 MCP**，复制其固定服务器 URL。Claude.ai 和 ChatGPT 通过 AliasMode 登录与 OAuth 连接。Claude Code 以及其他支持 bearer 的客户端也可以将界面上显示的访问密钥放入机密请求头中使用。完整的设置与 Playwright 工作流见 [Claude 与 ChatGPT 连接器指南](https://aliasmode.com/docs/connectors/)。

高级用户可以通过随包提供的辅助程序创建更多可独立撤销的连接器：

```powershell
$aliasmode = "$env:LOCALAPPDATA\AliasMode\aliasmode-mcp.exe"
& $aliasmode remote-mcp create --name "Linux Claude"
& $aliasmode remote-mcp list
& $aliasmode remote-mcp revoke --id <connector-id>
```

设置中的访问密钥存储在 Windows 凭据管理器中。辅助程序额外创建的密钥只返回一次，请将其保存在远程客户端的机密设置中。不要将密钥放入脚本或日志中。OAuth Web 连接器从不需要访问密钥。设备离线时会返回错误，且绝不会将工作重定向到另一台机器。

对于同一次安装会话，该辅助程序还提供仅输出 JSON 的命令：

```powershell
$aliasmode = "$env:LOCALAPPDATA\AliasMode\aliasmode-mcp.exe"
& $aliasmode profiles list --json
& $aliasmode profiles create --name research --json
& $aliasmode browser open --profile <profile-id> --headless --json
& $aliasmode playwright run --profile <profile-id> --file .\task.mjs --json
& $aliasmode browser close --profile <profile-id> --json
```

带版本号的引导脚本会先尝试 winget；若不可用，则回退到指定的 GitHub Release 安装包，并在安装前校验其已公布的 SHA-256 清单。未签名的测试版安装包仍可能需要通过 Windows SmartScreen 或杀毒软件的批准。

### 平台矩阵

- **Windows：** 原生安装包、本地仪表板、本地 stdio MCP 以及远程 MCP 主机。
- **macOS：** 面向 Apple Silicon 和 Intel 的原生应用（终端安装或 `.dmg`）、本地仪表板、应用内更新以及本地 stdio MCP。源码运行方式仍然可用。
- **Linux：** 面向 x64 的原生应用（终端安装）、本地仪表板、应用内更新、本地 stdio MCP 以及远程 MCP 主机。

### 公开文档契约

网站从本仓库复制了两份契约：

- `docs/public/local-api.openapi.json`：回环 Local API 的 OpenAPI 3.1 定义。见 [aliasmode.com/docs/local-api](https://aliasmode.com/docs/local-api/)。
- `docs/public/mcp-tools/`：由 MCP 主机生成的带版本 MCP 工具目录。见 [aliasmode.com/docs/mcp](https://aliasmode.com/docs/mcp/)。

`bun run docs:public` 会重新生成它们；当已提交的文件与源码不一致时，`bun run docs:public:check` 会失败。

## 浏览器运行时

AliasMode Firefox 是 AliasMode 自研的指纹引擎，基于 Camoufox 构建，以 MPL-2.0 许可发布于 [aliasmode/aliasmode-firefox](https://github.com/aliasmode/aliasmode-firefox)。AliasMode 从该仓库的 Releases 中下载它，并在启动前校验压缩包与可执行文件的 SHA-256 哈希。Firefox 环境使用 Firefox 附加组件，而非 Chrome 扩展。自动化通过 Playwright（用 `firefox.connect` 连接到 Local API 返回的 `ws.playwright` URL）和 MCP 访问它们，而非通过 CDP。

新建环境在 Windows 上使用 AliasMode Chromium，在 macOS 和 Linux 上使用 AliasMode Firefox。未指定浏览器的导入环境也采用相同的默认设置。Local API 在每台电脑上创建的都是 Chromium 环境，除非请求中指定了 Firefox，因为它的大多数客户端使用 CDP。Chromium 环境使用 Chromium 155：在 Windows 上即 AliasMode Chromium，发布于 [aliasmode/aliasmode-chromium](https://github.com/aliasmode/aliasmode-chromium)；在 macOS 和 Linux 上则为测试版。AliasMode 在首次使用时下载它，并校验固定版本的压缩包与可执行文件 SHA-256 哈希。

对于明确要求使用它的 Chromium 环境，CloakBrowser 仍然可用。同一台电脑上的 CloakBrowser 环境可以彼此链接，因此如需相互独立的身份，请使用 AliasMode Chromium 或 AliasMode Firefox。AliasMode 在首次使用时从其官方 Releases 下载 CloakBrowser，并校验固定版本的压缩包与可执行文件 SHA-256 哈希。该运行时免费附带：无需单独购买 CloakBrowser，也无需订阅或账户。CloakBrowser 二进制文件是第三方组件，不属于本仓库，也不适用 Apache-2.0 许可。

## 支持 AliasMode

AliasMode 免费且开源。支持者为服务器和引擎构建提供资金：[成为支持者](https://aliasmode.com/supporters/)。

[![AliasMode 合作伙伴](https://aliasmode.com/_am/supporters/logos.svg?tier=partner)](https://aliasmode.com/supporters/)

## 安全

如需产品帮助，请发送邮件至 [support@aliasmode.com](mailto:support@aliasmode.com)。请按照 [SECURITY.md](SECURITY.md) 中的流程，将漏洞私下报告至 [security@aliasmode.com](mailto:security@aliasmode.com)。不要在公开 issue 中包含 cookie、密码、代理凭据、TOTP 种子、环境导出文件或诊断压缩包。

## 许可证

AliasMode 依据 [Apache-2.0](LICENSE) 开源：本仓库是完整的桌面应用程序。AliasMode Firefox 引擎依据 MPL-2.0 在[其自己的仓库](https://github.com/aliasmode/aliasmode-firefox)中开源。CloakBrowser 引擎是免费附带的第三方组件，采用其自身的许可；AliasMode Cloud 是可选的托管服务。

由 [Xreacher](https://xreacher.com/) 团队构建。
