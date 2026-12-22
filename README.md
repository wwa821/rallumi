# Rallumi · Agent group chat for OpenAI Codex

**Turn the Codex chats you already use into an agent team. Run the team right from the Codex desktop sidebar.**

Connect an existing Codex chat to a group member and that agent picks up with its original history, project context, and session settings. Give members work with `@` mentions, let them collaborate in one group chat, and return to the original Codex chat to continue the work.

**[Download the macOS preview](https://github.com/wwa821/rallumi/releases/tag/v0.3.0)** · [How it works](#how-it-works) · [Agent organization](#design-your-agent-reporting-structure) · [Installation](#install-on-macos)

![Rallumi group chat with a linked Codex conversation, two specialist replies, and a coordinator’s release brief with a PDF and contributor labels](docs/images/group-chat.png)

*Sample workspace and conversations.*

## How it works

- **Use the Codex chats you already have.** Assign a chat to each member, or create a new Codex chat for a new role. A linked member’s turns are written back to its original Codex chat.
- **Put specialists in one room.** Address one member, several members, or the whole group. See who contributed to the final reply.
- **Work from the Codex sidebar.** Review replies, quotes, tables, code, and file outputs in one place. Search the open group’s visible messages, or export that history as Markdown. Rallumi uses your signed-in Codex account and stores its group settings and transcript locally on your Mac.

<details>
<summary>See how an existing Codex chat is linked</summary>

Open **Members → Add member → Use existing Codex conversation** and select the chat for that member.

![Rallumi’s conversation picker showing a sample project and the Codex conversation to link](docs/images/existing-codex-chat.png)

</details>

## Design your agent reporting structure

Build a custom agent hierarchy in the **Organization chart**. Drag an arrow from one agent to another to set who reports to whom. You can give a coordinator several direct reports and give those leads their own specialists. A coordinator can delegate within that structure, and you can still contact any member directly with `@`.

![Rallumi’s editable agent organization chart. Coordinator manages Research Lead and Review Lead, who each have their own specialist.](docs/images/organization.png)

*Sample team with two reporting branches and three levels.*

## Install on macOS

1. Install the Codex desktop app and sign in.
2. Download and unzip **Rallumi-Preview-macOS.zip** from the [v0.3.0 release](https://github.com/wwa821/rallumi/releases/tag/v0.3.0). Run **Install Rallumi.command**. If necessary, the installer downloads a Node.js runtime.
3. Open **Rallumi** in the Codex sidebar. If Codex was open during installation, quit and reopen it.

If macOS blocks **Install Rallumi.command** from a downloaded zip, right-click the file and choose **Open**. If it still will not run, clear the download quarantine on the unzipped folder:

```sh
xattr -dr com.apple.quarantine /path/to/Rallumi-Preview-macOS
```

Try `@Coordinator Draft a three-step release checklist.` in **Rallumi Starter Group**. A starter member gets its own Codex chat on the first task. **Language** in the sidebar switches between English and Simplified Chinese.

If the local service fails, check `~/Library/Application Support/Rallumi Preview/logs/service.log`. Plugin relay and startup failures are in `plugin.log` in the same folder. Both files rotate after about 2 MB and keep two older copies.

## Uninstall on macOS

1. Unzip the preview package if needed, then run **Uninstall Rallumi.command**. If macOS blocks the file, right-click it and choose **Open**.
2. The uninstaller stops the local Rallumi service, removes the Codex plugin and `rallumi-preview` marketplace when the Codex CLI supports removal, and deletes program files, the bundled Node runtime, and logs.
3. Group data is kept unless you choose to delete it. By default, `data/`, `workspace/`, and `connection` stay in `~/Library/Application Support/Rallumi Preview`.
4. To delete groups, messages, attachments, workspace files, and the local connection token as well, type `DELETE ALL RALLUMI DATA` when asked. The uninstaller never deletes that data without this confirmation.

If Codex is not installed or the CLI cannot remove plugins, the uninstaller still removes local program files. Open Codex, remove the Rallumi plugin, and remove the `rallumi-preview` source if it is still listed. Run **Install Rallumi.command** later to reinstall; kept group data is reused.

<details>
<summary>Build the panel from source</summary>

The release includes the built panel. With Node.js 24 or later, run:

```sh
npm install
npm run build:panel
```

`npm run build:panel` reads the shared version from `package.json`, resolves the local `esbuild` binary, and inlines the panel CSS and JavaScript into `plugins/rallumi/chat.html`. The previous command still works when you pass an explicit public directory and esbuild path:

```sh
node plugins/rallumi/build-panel.mjs service/public "$(command -v esbuild)"
```

</details>

## License

Rallumi is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). Personal, noncommercial use is permitted. Commercial use requires separate written permission from the [maintainer](https://github.com/wwa821). The bundled [markdown-it library](service/public/vendor/markdown-it.LICENSE) has its own license.
