<h1 align="center">Rallumi · Group chat for OpenAI Codex</h1>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  Bring your existing Codex conversations into one room, right in the Codex sidebar.<br>
  Each agent keeps its own context. Ask a lead for one answer from the team.
</p>

<p align="center">
  <strong><a href="https://github.com/wwa821/rallumi/releases/download/v0.4.1/Rallumi-Preview-macOS.zip">Download for macOS</a></strong>
  &nbsp; · &nbsp; <a href="#get-started">Get started</a>
  &nbsp; · &nbsp; <a href="https://github.com/wwa821/rallumi/releases/tag/v0.4.1">Release notes</a>
</p>

https://github.com/user-attachments/assets/3b4aa9f0-3898-460b-9e57-02cb66632015

<sub>Rallumi in the Codex sidebar · 28 seconds · Original soundtrack · Sample conversations in a recreated desktop window.</sub>

## From separate chats to a shared decision

> **You**  `@Lead Can we ship offline mode today?`

**Research** brings in the product promise from an earlier Codex chat. Offline edits must sync on reconnect. **QA** reports that reconnecting duplicates a note. **Lead** makes the call to hold the release, fix the duplicate, and rerun the sync test.

### Keep the context you already built

Open **Members → Add member → Use existing Codex conversation**. Pick a conversation by project or title. New turns for that member go back into the original Codex chat, where you can pick up the work later.

<details>
<summary>See the conversation picker</summary>

![Choosing the Offline notes product brief from a sample Codex project](docs/images/existing-codex-chat.png)

</details>

### Decide who works with whom

Drag an arrow from a lead to a direct report in **Members**. Give a lead several specialists, or build multiple levels. Mention the lead to delegate through that team, or use `@QA` to go straight to one member.

![Editable agent hierarchy in the demo team. Research, QA, and Writer report to Lead.](docs/images/organization.png)

**Follow the work.** Contributor labels show who helped with a reply. Search by message, author, or attachment, jump to a match, or export the visible group history as Markdown.

## Get started

1. Install the Codex desktop app on macOS and sign in.
2. Unzip the [macOS preview](https://github.com/wwa821/rallumi/releases/download/v0.4.1/Rallumi-Preview-macOS.zip) and double-click **Install Rallumi.command**. The installer sets up the plugin and its local service, downloading Node.js if needed.
3. Quit and reopen Codex, then select **Rallumi** in the sidebar. Follow the interactive tour to create a group, add members, organize your team and send a message. You can skip the tour or restart it from **Quick start**.
4. In **Rallumi Starter Group**, try this first message.

   > `@Coordinator Ask Research and Review for the top two risks in a launch plan.`

A new installation starts with an empty group and four agents. Each gets a Codex chat on its first task. Choose **Language** in the sidebar for English or Simplified Chinese.

**Where your work goes.** Rallumi stores group settings, messages, and attachments on your Mac. Tasks run through your signed-in Codex account. Removing a group message does not erase it from a linked Codex conversation. Deleted groups can be restored from **Archived groups**, or permanently deleted after confirmation. Linked Codex conversations are retained.

<details>
<summary>Upgrade, troubleshoot, or uninstall</summary>

- **Upgrade** by running the new installer and reopening Codex. Your existing preview data stays in place.
- **Installation blocked?** Open the included **Start Here.html** for macOS setup instructions.
- **Pinyin producing plain letters after switching views?** Copy any unsent draft, then refresh the Rallumi panel.
- **Connection problems?** Check `service.log` and `plugin.log` under `~/Library/Application Support/Rallumi Preview/logs/`. Review logs for private information before sharing.
- **Uninstall** with **Uninstall Rallumi.command**. By default it keeps your groups, files, workspace, and connection token for reinstallation. Deleting that data requires explicit confirmation. If the Codex CLI cannot remove the plugin, remove Rallumi and the `rallumi-preview` source in Codex.

</details>

<details>
<summary>Build and test the panel</summary>

The release includes the built panel. For development, use Node.js 24 or later.

```sh
npm ci
npm run build:panel
npm test
npm run check:panel
```

Edit the shared interface in `service/public/`. The build bundles it into `plugins/rallumi/chat.html`.

</details>

## License

Rallumi is source-available under [PolyForm Noncommercial 1.0.0](LICENSE). Personal, noncommercial use is permitted. For commercial use, request written permission from the [maintainer](https://github.com/wwa821). The bundled [markdown-it library](service/public/vendor/markdown-it.LICENSE) has its own license.
