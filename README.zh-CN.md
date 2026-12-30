<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/rallumi-wordmark-dark.svg">
    <img src="docs/images/rallumi-wordmark.svg" alt="Rallumi" width="288">
  </picture>
</p>

<h1 align="center">在 Codex 里，开启 Agent 群聊。</h1>

<p align="center">
  Rallumi 将已有的 OpenAI Codex 会话接入侧边栏群聊。<br>
  保留各个 Agent 的原有上下文，自定义团队结构，在同一个群聊中协作。
</p>

<p align="center">
  <strong><a href="https://github.com/wwa821/rallumi/releases/download/v0.4.1/Rallumi-Preview-macOS.zip">下载 macOS 版 ↓</a></strong>
  &nbsp; · &nbsp; <a href="https://github.com/wwa821/rallumi/releases/tag/v0.4.1">v0.4.1 预览版</a>
  &nbsp; · &nbsp; <a href="#快速开始">快速开始</a>
</p>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

https://github.com/user-attachments/assets/3b4aa9f0-3898-460b-9e57-02cb66632015

<sub>产品宣传片 · 28 秒 · 原创配乐 · 虚构示例会话。</sub>

## 为 Codex 多 Agent 协作而设计

### 延续已有会话的上下文

把正在使用的 Codex 会话关联为群成员。每位 Agent 保留原有上下文，新的任务和回复也会写回原会话。

<details>
<summary>查看会话选择界面</summary>

![从示例 Codex 项目选择已有会话](docs/images/existing-codex-chat.png)

</details>

### 自定义 Agent 团队架构

在「群成员」中拖动箭头，建立多层级汇报关系。点名负责人即可协调多位专业 Agent，也可以直接向某个成员提问。

![团队组织架构示例](docs/images/organization.png)

### 在一个群聊中完成协作

向全群发送消息，或通过 `@成员` 指定收件人。在 Codex 侧边栏集中查看贡献成员、回复和文件，搜索历史消息或导出可见的群聊记录。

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

## 许可证

Rallumi 根据 [PolyForm Noncommercial 1.0.0](LICENSE) 许可证公开源代码，允许个人非商业使用。商业使用需获得 [项目维护者](https://github.com/wwa821) 的书面授权。随软件提供的 [markdown-it 库](service/public/vendor/markdown-it.LICENSE) 使用其自身许可证。
