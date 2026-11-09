# Meet Captions Extractor

Chrome extension (Manifest V3) that records Google Meet live captions and
downloads them as a plain-text transcript for analysis.

## Install (unpacked)

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder.

## Usage

1. Join a Google Meet call and turn on captions (CC). Recording starts
   automatically.
2. While captions are on, a **CC** button (with a line-count badge)
   appears in the Meet control bar next to the captions button. Click it to
   open a panel showing the latest recorded lines, with **Download .txt** and
   **Clear** (reset before a new call).
3. The extension icon in the toolbar opens the same controls as a popup.

### Sessions per meeting

Each meeting gets its own session, keyed by the meeting code in the URL.
Leaving a meeting and joining another one no longer merges the two
transcripts — the meeting you just left collapses into a row showing its
title, start date, a **Download .txt** button (with that meeting's line
count) and a delete button. Rejoining or refreshing mid-call resumes the
existing session instead of starting a new one. Previous meetings persist
until you delete them, capped at the 20 most recently started.

### Download folder

The popup has a **Settings** section with a folder path field. Set it to a
path (e.g. `meets/2026`) and transcripts save silently into that subfolder
of your browser's Downloads directory; leave it empty and the browser asks
where to save on every download. The path is relative to the Downloads
folder — absolute paths and `..` segments are rejected, because Chrome's
downloads API does not allow them.

## Use from an agent (optional)

A small local service lets an agent read the running transcript without a
download. Without it the extension works exactly as before.

```
node cli/index.js serve            # start the service (127.0.0.1:47821)
node cli/index.js read             # print the whole transcript
node cli/index.js read --tail 20   # last 20 lines
node cli/index.js read --since 05:30
node cli/index.js watch            # print each line once it is final
node cli/index.js watch --raw      # print every update
node cli/index.js wait-finish      # block until the meeting ends
```

`wait-finish` returns after 30 seconds without new captions and prints
`Meeting finished (<title>, N lines). Read it with: meet-captions read`. Run it
as a background command in an agent session: the session wakes up when the
command exits and can then call `read`. Over HTTP the same is `GET /wait-finish`.
If the meeting already ended, it answers at once.

The extension finds a running service by itself (it checks every 5 seconds)
and sends the captions to it. Stop the service and recording continues as
usual. The service listens on `127.0.0.1` only and accepts captions only from
the extension. `--port N` changes the port for the CLI, but the extension
looks for the default port only. The CLI is not part of the extension zip.

## Notes

- Captions carry no timestamp in Meet — times are measured from when
  recording started (`mm:ss`).
- The full transcript is kept in memory (and mirrored to
  `chrome.storage.local`), so lines Meet drops from the on-screen captions
  are preserved.
- Reloading the tab mid-call may duplicate the last few visible lines.
- The extension requests the `downloads` permission so its background
  service worker can save files on your behalf (content scripts cannot call
  `chrome.downloads` directly).
