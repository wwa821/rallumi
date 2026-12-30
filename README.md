<h1 align="center">Rallumi · Group chat for OpenAI Codex</h1>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  Bring your existing Codex conversations into one room, right in the Codex sidebar.<br>
  Each agent keeps its own context. Ask a lead for one answer from the team.
</p>

<p align="center">
  <strong><a href="https://github.com/wwa821/rallumi/releases/download/v0.4.1/Rallumi-Preview-macOS.zip">Download for macOS</a></strong>
  &nbsp; · &nbsp; <a href="#get-started">Get started</a>
  &nbsp; · &nbsp; <a href="#windows-experimental">Windows (experimental)</a>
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

## Windows (experimental)

**Source builds only.** The release ZIP above is for macOS. Windows testing used Windows 11 x64 (build 26300), the native Store app (26.1218.14179.0) and its bundled Codex CLI. Local plugin installation must be allowed. See [Windows setup](Start%20Here.html#windows) or [简体中文](先看这里.html#windows).

1. Check out the Windows changes, or select **Code → Download ZIP** on a branch containing `Install Rallumi.bat` and `Uninstall Rallumi.bat`. Extract the entire tree to a local drive. Keep the folder for uninstalling. The panel is prebuilt.
2. Sign in to Codex, quit it completely, then double-click **Install Rallumi.bat** as your regular user. It looks for the Store CLI and checks for plugin support. Use Node.js 24+ with `node:sqlite`. If a compatible Node is missing from PATH, Windows PowerShell fetches a private Node.js 24.24.0 from nodejs.org and checks its pinned [SHA-256](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt) before use.
3. Reopen Codex and look for **Rallumi** in the sidebar. The starter group has four agents. Try `@Coordinator Hello`. For `@Lead`, create a group and choose **Members → Add member** to add a member named `Lead` first. Real requests use your signed-in Codex account.

**Missing sidebar entry?** Press **Win + R**, paste `codex://plugins/rallumi@rallumi-preview/app/rallumi_open` and press Enter. This requests the installed group chat directly.

**What was tested.** After a desktop restart Codex reported the plugin ready. Opening the direct link started the service and Codex made repeated panel requests without errors. Group creation, membership and a Chinese mention were tested in a local host with a simulated reply. Sidebar visibility, linked conversations, live replies and history after a full desktop restart still need visual verification. ARM64 and WSL are untested.

### Windows data and upgrades

Open `%LOCALAPPDATA%\Rallumi Preview\` in Explorer. Quit Codex before upgrading or removing Rallumi. Running the new installer preserves `data\room.sqlite`, attachments, `workspace` and `connection`. Reinstall if a Store update changes the CLI path.

Double-click **Uninstall Rallumi.bat**. Enter removes program files, the private runtime and logs, keeping the above data for reinstallation. To remove that data as well, type `DELETE ALL RALLUMI DATA` exactly. Any other nonempty input cancels. Linked Codex chats remain in Codex. If automatic removal fails, remove Rallumi and the `rallumi-preview` source in Codex.

### Windows troubleshooting

- **Blocked installer or checksum error.** Stop and confirm the source with the maintainer or IT. Keep SmartScreen, Defender, the firewall and execution policy in place. If PowerShell cannot run the runtime bootstrapper, use a verified [official Node.js](https://nodejs.org/en/download) 24+ on PATH. Never run a rejected download.
- **Port in use.** The default is `127.0.0.1:4321`. Leave unrelated processes running. To use a free port, run the following in PowerShell from the extracted folder. Subsequent upgrades reuse the configured port.

  ```powershell
  $env:ROOM_PORT = '48727'
  & '.\Install Rallumi.bat'
  ```

- **Cannot verify a listener or replace files.** Fully exit Codex, then retry. When Windows blocks process inspection, Rallumi stops the operation. Ask IT for help if the restriction persists.
- **Paths and logs.** Local paths containing spaces and Chinese characters were tested. Keep the UTF-8 files intact. Check `logs\service.log` and `logs\plugin.log` under the data root. Logs rotate at about 2 MiB with two older copies. Review them for private details before sharing. Never share `connection` or the generated `.mcp.json`.

## License

Rallumi is source-available under [PolyForm Noncommercial 1.0.0](LICENSE). Personal, noncommercial use is permitted. For commercial use, request written permission from the [maintainer](https://github.com/wwa821). The bundled [markdown-it library](service/public/vendor/markdown-it.LICENSE) has its own license.
