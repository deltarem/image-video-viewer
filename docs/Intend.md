# Local Media Viewer | Product intent

## Purpose

Browse a local photo and video archive without importing files or changing the way they are organised. A user should be able to open a folder, recognise a photo or clip visually, view it, and return to the same place in the collection.

The proposed first release targets one person using a Windows PC. The browser and application run on that PC. Originals remain read-only and media stays local.

## First visit

1. Show **Choose root folder** and explain that the app will scan the chosen folder and its subfolders.
2. Open the Windows folder picker. Cancelling leaves the current view unchanged.
3. Once the folder is readable, show it as the selected root on the left. Start filling the grid on the right as files are discovered.
4. Display a running count such as **Scanning · 128 items found**. When finished, show the final count and any skipped items or folders.
5. Let the user browse, open media or change the root while scanning continues.

## Dashboard

| Area | Behaviour |
| --- | --- |
| Toolbar | Show the selected folder breadcrumb, **Change root**, **Refresh**, **Include subfolders** and **Sort by date**. Make breadcrumb segments selectable. |
| Left panel | Show the root and nested folders, including empty folders. Expand or collapse a branch with its arrow. Select a folder by its name. Highlight the current selection. |
| Right panel | Show a scrollable grid of image and video thumbnails. Keep the folder tree visible while scrolling. Adapt the number of columns to the available width. |
| Thumbnail | Preserve aspect ratio. Show filename and a video badge with duration when known. In recursive mode show the relative parent folder to distinguish duplicate names. |
| Carousel dialog | Open the clicked photo or video over the dashboard. Show filename, relative folder, position, Previous, Next and Close. |

**Include subfolders** starts on and retains its setting when the user changes folders. With it on, a selected folder includes all its descendants. With it off, only files directly inside that folder appear. Expanding a branch alone never changes the grid.

For example, suppose the root contains `cover.jpg`, `Trips/001.MOV`, `Trips/Beach/001.jpg` and `Family/001.jpg`.

| Selection | Include subfolders | Expected grid |
| --- | --- | --- |
| Root | On | All four items |
| Trips | On | The movie and the beach photo |
| Trips | Off | The movie only |
| Root | Off | The cover photo only |

**Sort by date** starts off. With it on, the same selection is shown from the newest to the oldest item, in the grid and in the carousel. Each month begins on a new row under its name, as in Google Photos. Years along the right edge, with a dot for each month, show where in time the grid is. Click or drag there to jump to a date. The date is the one stored in the photo or video when it was taken, and otherwise the modified date of the file. Reading the dates must not delay the scan or the first previews.

Use natural filename ordering within each folder so that 2.jpg comes before 10.jpg. Group by relative folder path after scanning. Keep the visible item anchored if the grid reorders.

## Media carousel

Click any image or video thumbnail, or focus it and press Enter, to open a modal carousel at that exact item. Show the existing thumbnail immediately while the full image or video loads. Keep the dashboard in place behind the dialog.

- Use **Previous** and **Next** or the left and right arrow keys to move through the entire current selection, including items outside the loaded grid page. Respect folder scope, subfolder settings and grid order. Never intercept keys used by video or zoom controls.
- Show a position such as **100 of 12,450**. Next should open item 101 even if the grid has loaded only 100 cards. Disable Previous at the start and Next at the end. Disable both for a single item.
- During a scan, keep discovery order and append newly found items. Label the count **100 of 145 found so far**. Enable Next as more items arrive. If scanning finishes, defer reordering until the dialog closes.
- Fit photos within the dialog. Support zoom, pan and reset. Reset zoom on each slide. Show video posters with play, pause, seek, volume, playback speed and fullscreen controls. While the pointer is over the seek bar, show a small picture of that moment with its time. Start playback on request. Stop audio and video immediately on navigation or close.
- Keep navigation available while media loads or if a file fails. Rapid navigation must always settle on the last requested item.
- Keep keyboard focus inside the dialog and announce slide changes to screen readers. **Close** or Escape returns to the original card and scroll position. In fullscreen, the first Escape exits fullscreen. If the grid has reordered, keep the original card in view.

## Responsiveness with large collections

Support more than 10,000 mixed photos and videos. Test with both 10,001 and 30,000 files. Users should be able to scroll, switch folders and browse the carousel while indexing continues. Show useful previews first and upgrade them in place.

The following are proposed release targets on the reference PC defined in [tech.md](./tech.md). Each timing must hold for at least 95% of samples.

| User action | Target |
| --- | --- |
| Confirm a readable root with an empty app cache | First thumbnail visible within 2 seconds |
| Select an indexed folder with cached thumbnails | First visible row painted within 200 ms |
| Open the carousel or change slides with a cached thumbnail | Correct preview and controls painted within 100 ms |
| Scroll a populated grid on a 60 Hz display | Frame intervals at or below 20 ms |

Measure full-resolution image loading and video startup separately. A slow drive or large file may delay decoding. The user must still be able to navigate or close the dialog.

## Media and recovery

Target JPEG, PNG, WebP and GIF images, plus videos in MP4, QuickTime, WebM, Matroska, MXF, AVCHD and MPEG-TS, 3GP, AVI, Windows Media, MPEG, Flash and Ogg files. [formats.md](./formats.md) says what is supported and what has been checked. Show a still thumbnail for animated files. Play a video as it is if the browser can, and otherwise convert it while it is watched, without changing the original or saving a copy. Keep a video card visible even if only its thumbnail can be decoded.

| Situation | Expected response |
| --- | --- |
| Folder contains no matching files | Show **No media found** only after scanning finishes. If subfolders are excluded, offer to include them. |
| Root cannot be opened | Explain the problem and keep the previous root active. Offer retry or another folder. |
| Subfolder is inaccessible | Continue scanning other folders and report the skipped location relative to the root. |
| Thumbnail fails | Keep a labelled placeholder and let the user try opening the original. |
| Video cannot play, even converted | Say why, as far as it is known: FFmpeg missing, damaged, copy-protected, or sound only. Keep navigation available. |
| File moved or drive disconnected | Explain that the file is unavailable. Offer refresh or a new root. |

Refresh rescans the current root and restores the selected folder if it still exists. A successful root change clears the previous tree, grid and viewer. A new application session begins with the picker button.

## Release checks

- Verify every row in the example above, including both files named 001.jpg.
- Open a large archive and confirm that the first available cards appear before the scan finishes. Scroll and change folders during the scan.
- Switch roots mid-scan. Confirm that late results from the old root never appear.
- Cross the 100/101 page boundary in both directions with an image and a video. Check the counter, first and last items, single-item folders and navigation past a broken file.
- Run the performance checks above and record results for both collection sizes.
- Seek within a long video, move to an image and close the viewer. Confirm that audio stops and the original card regains focus.
- Check that scanning and viewing leave the archive unchanged and work without an internet connection.

## Outside the first release

Editing, renaming, moving, deleting, cloud synchronisation, remote access, saving converted videos, playing copy-protected files and background monitoring of filesystem changes are deferred. Use **Refresh** to discover changes.
