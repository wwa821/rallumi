<h1 align="center">Rallumi · Codex 多 Agent 群聊</h1>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">
  将已有 Codex 会话接入同一个群聊，直接在 Codex 侧边栏使用。<br>
  每位 Agent 保留自己的会话上下文，可以指定负责人，汇总团队的协作结果。
</p>

<p align="center">
  <strong><a href="https://github.com/wwa821/rallumi/releases/download/v0.4.1/Rallumi-Preview-macOS.zip">下载 macOS 版</a></strong>
  &nbsp; · &nbsp; <a href="#快速开始">快速开始</a>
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

## 许可证

Rallumi 根据 [PolyForm Noncommercial 1.0.0](LICENSE) 许可证公开源代码，允许个人非商业使用。商业使用需获得 [项目维护者](https://github.com/wwa821) 的书面授权。随软件提供的 [markdown-it 库](service/public/vendor/markdown-it.LICENSE) 使用其自身许可证。
