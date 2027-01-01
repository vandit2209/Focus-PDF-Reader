# Updates and uninstalling

Margin looks for new versions by itself and asks before it restarts. **Settings → What's new** lists what changed. In the app, this section is called **Updates**.

![The notes on each version, inside Settings](../docs/screenshots/whats-new.png)

## Update

| You have | What to do |
| --- | --- |
| Mac app | Choose **Restart to update**, or just quit. Your PDFs open again |
| Windows app, Linux AppImage | Agree, or just quit |
| Debian or Ubuntu package | Margin downloads and opens the new version. Install it there |
| Local version | Run `git pull`, or download the project again |
| Website | Nothing. It is always the newest |

Margin checks when it starts and twice a day. **Settings → Updates** has a button to check now, and a switch to stop checking.

## How a Mac update stays small

Most of the app is Chromium, the part that draws pages. It rarely changes, so there is no need to download it each time:

```mermaid
flowchart TD
  A["New version is published,<br/>also cut into pieces of 64 KB"] --> B["Margin gets a small list<br/>of the pieces"]
  B --> C{"Do I have<br/>this piece?"}
  C -- Yes --> D["Take it from the app<br/>you have"]
  C -- No --> E["Download it"]
  D --> F["Build the new app"]
  E --> F
  F --> G{"Fingerprints<br/>match?"}
  G -- Yes --> H["Swap when you restart"]
  G -- No --> I["Keep the version you have"]
```

If so much has changed that this does not pay, Margin offers the full download and tells you its size first.

## Uninstall

**Settings → Uninstall → Uninstall Margin…** removes the app and everything in its folder: settings, reading places, shortcuts, sign-in, study conversations and safety copies.

- **Your PDFs stay where they are**, with their marks inside.
- If some marks exist only in Margin, for example on a signed PDF, it lists those files first so that you can save them.
- The Margin extension in the Claude app is separate. Remove it in Claude's settings.

## In the code

[updates.mjs](../desktop/updates.mjs) looks for versions, [pieces.mjs](../desktop/pieces.mjs) does the small download, [replace.mjs](../desktop/replace.mjs) swaps the app and [uninstall.mjs](../desktop/uninstall.mjs) removes it.

[All guides](README.md)
