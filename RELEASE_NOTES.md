## 1.4.0

### Per-meeting sessions

Captions are now grouped per meeting instead of accumulating in one shared
transcript. Each meeting gets its own session, keyed by the meeting code in
the URL. Leaving a meeting and joining another no longer merges the two —
the meeting you left collapses into a row with its title, start date, a
**Download .txt** button carrying that meeting's line count, and a delete
button. Rejoining or refreshing mid-call resumes the existing session
rather than starting over. Previous meetings persist until deleted, capped
at the 20 most recently started.

If you have an existing recording from before this update, it is preserved
on first load as a "Previous recording" entry, downloadable and deletable
like any other session.

### Configurable download folder

The popup's new **Settings** section takes a folder path. Set it and
transcripts save silently into that subfolder of your Downloads directory;
leave it empty and the browser asks where to save every time. The path is
relative to Downloads — absolute paths and `..` segments are rejected,
matching a restriction Chrome's downloads API itself enforces.

This adds the `downloads` permission and a background service worker,
since content scripts cannot call `chrome.downloads` directly.

## Install (no clone required)

1. Download the `meet-captions-extractor-*.zip` from the **Assets** below.
2. Unzip it — you get a `meet-captions-extractor/` folder.
3. Open `chrome://extensions`, enable **Developer mode** (top-right).
4. Click **Load unpacked** and select the unzipped `meet-captions-extractor/` folder.

## Usage

1. Join a Google Meet call and turn on captions (CC). Recording starts automatically.
2. While captions are on, a round **CC** button (with a line-count badge) appears in the Meet control bar next to the captions button. Click it to open a panel with the latest lines, **Download .txt** and **Clear**.
3. The extension icon in the toolbar opens the same controls as a popup.

The full transcript is kept in memory (and mirrored to `chrome.storage.local`), so lines Meet drops from the on-screen captions are still preserved in the file.
