<h1 align="center">Rallumi · Codex 多 Agent 群聊</h1>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">
  将已有 Codex 会话接入同一个群聊，直接在 Codex 侧边栏使用。<br>
  每位 Agent 保留自己的会话上下文，可以指定负责人，汇总团队的协作结果。
</p>

<p align="center">
  <strong><a href="https://github.com/wwa821/rallumi/releases/download/v0.4.1/Rallumi-Preview-macOS.zip">下载 macOS 版</a></strong>
  &nbsp; · &nbsp; <a href="#快速开始">快速开始</a>
  &nbsp; · &nbsp; <a href="#windows">Windows 实验版</a>
  &nbsp; · &nbsp; <a href="https://github.com/wwa821/rallumi/releases/tag/v0.4.1">更新日志</a>
</p>

https://github.com/user-attachments/assets/3b4aa9f0-3898-460b-9e57-02cb66632015

<sub>直接在 Codex 侧边栏使用 Rallumi · 28 秒 · 原创配乐 · 演示采用虚构会话。</sub>

## 从独立会话到团队协作

> **你**  `@Lead 今天可以发布离线模式吗？`

**Research** 从已有 Codex 会话中找到了产品要求，离线编辑必须在重新联网时同步。**QA** 发现重新联网会产生重复笔记。**Lead** 汇总信息并决定暂缓发布，修复重复问题后重新测试。

### 延续已有上下文

打开 **群成员 → 添加成员 → 续接已有 Codex 会话**，按项目或标题选择会话。该成员的后续任务与回复会写回原会话，方便在 Codex 中继续工作。

<details>
<summary>查看会话选择界面</summary>

![从示例 Codex 项目选择产品需求会话](docs/images/existing-codex-chat.png)

</details>

### 自定义 Agent 组织架构

在 **群成员** 页面，从负责人的端点向下属拖动箭头，建立多层级协作关系。使用 @ 点名负责人，让它协调团队完成任务，也可以直接向某一位成员提问。

![团队组织架构示例](docs/images/organization.png)

**追踪协作结果。** 回复下方会显示贡献成员。支持按消息内容、作者或附件搜索，也可以将可见群聊记录导出为 Markdown。

## 快速开始

1. 安装 macOS 上的 Codex 桌面端并登录。
2. 下载并解压 [macOS 预览版](https://github.com/wwa821/rallumi/releases/download/v0.4.1/Rallumi-Preview-macOS.zip)，双击 **Install Rallumi.command**。安装程序会配置插件及本机服务，必要时下载 Node.js。
3. 完全退出并重新打开 Codex，点击侧边栏的 **Rallumi**。跟随交互式新手引导创建群聊、添加成员、设置组织架构并发送第一条消息。可以跳过，也可以在「使用说明」中重新开启。
4. 也可以在初始群聊 Rallumi Starter Group 中试发这条消息。

   > `@Coordinator 请 Research 和 Review 一起分析发布计划中的两个主要风险。`

新安装包含一个初始群聊和四位 Agent。每位 Agent 在首次接到任务时建立自己的 Codex 会话。点击左侧「语言」可以在英文和简体中文之间切换。

**本地数据。** 群聊设置、消息和附件保存在你的 Mac 上，任务通过已登录的 Codex 账户执行。删除群聊后，可在「已归档群聊」中恢复，也可确认永久删除。关联的 Codex 原会话会保留。

<details>
<summary>升级、故障排查和卸载</summary>

- **升级**，运行新版安装程序后完全退出并重新打开 Codex。旧版的本地数据会保留。
- **安装受阻**，打开安装包内的 **先看这里.html**，按照 macOS 安装说明操作。
- **切换视图后拼音只能输入字母**，复制尚未发送的草稿，再刷新 Rallumi 面板。
- **连接异常**，检查 `~/Library/Application Support/Rallumi Preview/logs/` 内的 `service.log` 和 `plugin.log`。分享日志前注意隐私。
- **卸载**，运行 **Uninstall Rallumi.command**。默认保留群聊、文件、工作区和连接凭证，以便重新安装。删除数据需明确确认。如果 CLI 无法自动移除插件，可在 Codex 中移除 Rallumi 及 `rallumi-preview` 来源。

</details>

<details>
<summary>开发与测试</summary>

发行包已经包含构建完成的面板。开发需 Node.js 24 或更高版本。

```sh
npm ci
npm run build:panel
npm test
npm run check:panel
```

在 `service/public/` 中编辑共享前端代码，构建后会打包到 `plugins/rallumi/chat.html`。

</details>

## Windows

**实验版仅提供源码。** 上方的发行包适用于 macOS。已测试的环境为 Windows 11 x64（内部版本 26300）、商店版 Codex（26.1218.14179.0）和随附的 CLI。需要允许安装本地插件。另见[中文安装说明](先看这里.html#windows)。

1. 在包含 `Install Rallumi.bat` 和 `Uninstall Rallumi.bat` 的分支上选择 **Code → Download ZIP**，或直接使用该分支的源码。完整解压到本机磁盘，保留文件夹以便卸载。面板已构建好。
2. 登录 Codex 后完全退出，以普通用户双击 **Install Rallumi.bat**。安装程序会查找商店版 CLI 并检查插件支持。需要支持 `node:sqlite` 的 Node.js 24 或更高版本。若 PATH 中没有兼容版本，Windows PowerShell 会从 nodejs.org 下载专用的 Node.js 24.24.0，并核对预置的 [SHA-256](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt)。
3. 重新打开 Codex，在侧栏查找 **Rallumi**。初始群有四位成员，可以试发 `@Coordinator 你好`。如需使用 `@Lead`，请先新建群聊，在「群成员 → 添加成员」中添加名为 `Lead` 的成员。真实任务使用你登录的 Codex 账号。

**找不到侧栏入口？** 按 **Win + R**，粘贴 `codex://plugins/rallumi@rallumi-preview/app/rallumi_open` 并回车，直接请求打开已安装的群聊面板。

**验证范围。** Codex 重启后已报告插件就绪。使用直达链接后服务启动，面板连续请求未报错。本地测试宿主已验证建群、添加成员、中文提及与模拟回复。侧栏实际显示、原有会话绑定、真实回复、桌面重启后的历史记录、ARM64 和 WSL 仍待验证。

### 数据、升级和卸载

在资源管理器中打开 `%LOCALAPPDATA%\Rallumi Preview\`。升级或卸载前请完全退出 Codex。重新运行安装程序会保留 `data\room.sqlite`、附件、`workspace` 和 `connection`。如果商店更新改变了 CLI 位置，请重新安装。

双击 **Uninstall Rallumi.bat**。直接回车将移除程序、专用运行时和日志，保留上述数据。只有准确输入 `DELETE ALL RALLUMI DATA` 才会同时删除数据。其他非空输入会取消卸载。关联的 Codex 对话会保留。自动移除失败时，可在 Codex 中手动移除插件和 `rallumi-preview` 来源。

### Windows 故障排查

- **安装被拦截或校验失败。** 停止安装，向维护者或 IT 核对来源。保留 SmartScreen、Defender、防火墙和执行策略。若 PowerShell 无法运行引导脚本，可将已校验的[官方 Node.js](https://nodejs.org/en/download) 24 或更高版本加入 PATH。切勿运行校验失败的文件。
- **端口冲突。** 默认地址为 `127.0.0.1:4321`。保留其他进程，在解压目录的 PowerShell 中指定空闲端口并安装。后续升级会沿用该端口。

  ```powershell
  $env:ROOM_PORT = '48727'
  & '.\Install Rallumi.bat'
  ```

- **无法核实端口或替换文件。** 完全退出 Codex 后重试。若 Windows 禁止检查进程，安装程序会停止。限制持续时请联系 IT。
- **路径与日志。** 已验证含中文和空格的本地路径。请保留原始 UTF-8 文件。数据目录内的 `logs\service.log` 和 `logs\plugin.log` 约每 2 MiB 轮转一次，各保留两份旧日志。分享前请移除隐私信息，不要分享 `connection` 或生成的 `.mcp.json`。

## 许可证

Rallumi 根据 [PolyForm Noncommercial 1.0.0](LICENSE) 许可证公开源代码，允许个人非商业使用。商业使用需获得 [项目维护者](https://github.com/wwa821) 的书面授权。随软件提供的 [markdown-it 库](service/public/vendor/markdown-it.LICENSE) 使用其自身许可证。
