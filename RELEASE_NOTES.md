## 1.5.1

### Captions are recorded again

The extension could stay attached to an unrelated region of the page when
captions were switched on after the call started, and then record nothing
useful. It now re-checks the captions region every second and switches to it.

### Recurring meetings get one transcript per call

A recurring meeting reuses the same code, so a new call used to append to the
previous transcript. If the last recorded line is more than 2 hours old, the
old transcript moves to **Previous meetings** and a new one starts.

### CLI: `wait-finish`

`node cli/index.js wait-finish` blocks until the meeting ends, so an agent
knows when to stop reading.

## 1.5.0

### Optional CLI service for agents

`node cli/index.js serve` starts a local service. The extension connects to
it by itself and pushes captions, so an agent can run `read` or `watch`
instead of downloading a file. Without the service nothing changes.

### Button works again in Meet's new control bar

Meet renamed the captions toggle icon; the in-bar button is found by the new
icon again.

## 1.4.1

### In-bar button fits Meet's redesigned control bar

Meet's new control bar is laid out as a grid of pill-shaped buttons. The
**CC** button used to land inside the captions toggle's own cell as a 48px
circle; it now takes its own cell in the bar and copies the size and shape
of the captions toggle next to it.

### Clean shutdown after an extension reload

Reloading or updating the extension no longer leaves already-open Meet tabs
logging errors every second. The orphaned script stops, removes its button
and logs once asking you to reload the tab.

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
