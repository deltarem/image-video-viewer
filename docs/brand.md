# Local Media Viewer | Brand and UX guide

This guide sets the look, wording and screen structure for the app described in [spec.md](./spec.md). It is written to be implemented directly as CSS custom properties and React components.

## 1. Principles

1. **The photos supply the colour.** The interface is neutral grey with one blue accent. Nothing in the chrome competes with the media.
2. **Never block.** Loading shows in place: skeletons, inline spinners, status text. No modal "please wait" screens.
3. **Keep the user's place.** Selection, scroll position and focus survive scans, reorders and closing the viewer.
4. **Keyboard and mouse are equal.** Every action has a visible control and a keyboard path.
5. **Say what happened in plain words.** Short status text, real numbers, and a next step when something fails.

Hard rules: no gradients, no shimmer effects, no single-edge accent borders or one-side divider lines, no emojis.

---

## 2. Name and icon

| Item | Value |
| --- | --- |
| Product name | Local Media Viewer |
| Browser tab title | `<selected folder name> · Local Media Viewer`, or `Local Media Viewer` before a root is chosen |
| Wordmark | Product name set in Segoe UI Variable Display, semibold, text colour. No logo lockup needed. |
| App icon / favicon | Accent-blue rounded square with a white photo frame and a small play triangle |

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="7" fill="#2F6BEA"/>
  <rect x="7" y="9" width="18" height="14" rx="2.5" fill="none" stroke="#FFFFFF" stroke-width="2"/>
  <path d="M14 13.2v5.6l4.8-2.8z" fill="#FFFFFF"/>
</svg>
```

Save as `src/app/icon.svg` so Next.js serves it as the favicon.

---

## 3. Typography

Windows 11 ships **Segoe UI Variable**, so the app uses it with no font files to bundle or download. That keeps the app fully offline and native-looking.

| Token | Stack |
| --- | --- |
| `--font-text` | `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif` |
| `--font-display` | `"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif` |
| `--font-mono` | `"Cascadia Mono", Consolas, ui-monospace, monospace` |

| Style | Size / line height | Weight | Font | Used for |
| --- | --- | --- | --- | --- |
| Caption | 12 / 16 | 400 | text | Card folder line, video badge, zoom percentage |
| Body small | 13 / 18 | 400 | text | Card filename, tree rows, breadcrumb, status text |
| Body | 14 / 20 | 400 | text | Default UI text, buttons, banners, menus |
| Subtitle | 16 / 22 | 600 | text | Viewer filename, empty-state titles |
| Title | 20 / 28 | 600 | display | Welcome heading |
| Display | 28 / 36 | 600 | display | Product name on the welcome screen |

- Counts, positions, durations and the zoom percentage use `font-variant-numeric: tabular-nums` so they don't jitter as numbers change.
- Relative paths in the skipped-items list use `--font-mono` at 12 / 16.
- Only two weights: 400 and 600.
- Long filenames are truncated in the middle (`IMG_2023…0412.jpg`), never wrapped, with the full name in `title`.

---

## 4. Colour

All text pairs meet WCAG AA (4.5:1). Focus rings and control borders meet 3:1. Ratios were checked with a script; the lowest values are listed in 4.4.

### 4.1 Dark theme (default when the system is dark)

| Token | Hex | Role |
| --- | --- | --- |
| `--bg` | `#141414` | App background, grid area |
| `--panel` | `#1C1C1C` | Folder tree panel |
| `--raised` | `#262626` | Toolbar, menus, popovers, hovered rows |
| `--thumb` | `#2B2B2B` | Thumbnail box behind images, skeletons |
| `--divider` | `#2E2E2E` | Decorative full outlines on menus and popovers only |
| `--control-border` | `#737373` | Outline of inputs, switch track off, secondary buttons |
| `--text` | `#EDEDED` | Primary text |
| `--text-2` | `#A8A8A8` | Secondary text: folder lines, status text |
| `--text-muted` | `#8F8F8F` | Hints, disabled labels |
| `--accent` | `#2F6BEA` | Primary button fill, switch on, selection marker |
| `--accent-hover` | `#2559C9` | Primary button hover |
| `--accent-pressed` | `#1F4DB0` | Primary button pressed |
| `--on-accent` | `#FFFFFF` | Text and icons on accent fills |
| `--accent-text` | `#7AA7FF` | Links, accent text on dark surfaces |
| `--selected` | `#1F3359` | Selected tree row background |
| `--focus` | `#7AA7FF` | Focus ring |
| `--success` | `#55C78F` | Scan complete marker |
| `--warning` | `#F0B44C` | Skipped items, online-only marker |
| `--danger` | `#FF7A7A` | Errors |
| `--banner-info` | `#1F3359` | Info banner background |
| `--banner-warning` | `#3A2E12` | Warning banner background |
| `--banner-danger` | `#3B1B1B` | Error banner background |

### 4.2 Light theme

| Token | Hex |
| --- | --- |
| `--bg` | `#F4F4F4` |
| `--panel` | `#FFFFFF` |
| `--raised` | `#FFFFFF` (toolbar), hover rows `#EFEFEF` via `--hover` |
| `--thumb` | `#E8E8E8` |
| `--divider` | `#E2E2E2` |
| `--control-border` | `#8C8C8C` |
| `--text` | `#1A1A1A` |
| `--text-2` | `#525252` |
| `--text-muted` | `#6B6B6B` |
| `--accent` | `#2F6BEA` |
| `--accent-hover` | `#2559C9` |
| `--accent-pressed` | `#1F4DB0` |
| `--on-accent` | `#FFFFFF` |
| `--accent-text` | `#1F5BD6` |
| `--selected` | `#DCE7FD` |
| `--focus` | `#1F5BD6` |
| `--success` | `#1C7A4A` |
| `--warning` | `#8A5A00` |
| `--danger` | `#C42B2B` |
| `--banner-info` | `#DCE7FD` |
| `--banner-warning` | `#FFF4DB` |
| `--banner-danger` | `#FDE7E7` |

### 4.3 Viewer (always dark, in both themes)

Photos are judged against a near-black surround, so the carousel ignores the system theme.

| Token | Hex | Role |
| --- | --- | --- |
| `--viewer-stage` | `#0B0B0B` | Area behind the photo or video |
| `--viewer-bar` | `#161616` | Top bar and zoom bar |
| `--viewer-control` | `#262626` | Previous / Next and icon buttons |
| `--viewer-control-hover` | `#333333` | Hover |
| `--viewer-text` | `#F2F2F2` | Filename, position |
| `--viewer-text-2` | `#B3B3B3` | Folder line |
| `--viewer-focus` | `#7AA7FF` | Focus ring |

Video badge on cards: `rgba(0, 0, 0, 0.72)` background with white text. Even over a pure white photo this composites to about `#474747`, giving white text 9.3:1.

### 4.4 Lowest checked contrast ratios

| Pair | Ratio |
| --- | --- |
| Dark muted text on `--raised` | 4.68 |
| White on `--accent` | 4.76 |
| Light muted text on `--bg` | 4.85 |
| Light `--control-border` on `--bg` | 3.06 |
| Dark `--control-border` on `--raised` | 3.19 |
| Light `--focus` on `--thumb` | 4.86 |

Re-run the contrast check whenever a token changes.

### 4.5 How colour is used

- Accent blue appears in only four places: primary buttons, the on state of switches, the selected tree row, and focus rings. Nothing else is blue.
- Panels are separated by background tone (`--panel` next to `--bg`, `--raised` toolbar), never by a hairline on one edge.
- Selected tree rows use the `--selected` background over the full row. No left-edge bar.
- Banners use a full tinted background and an icon. No coloured stripe on one side.
- `--divider` is only for complete outlines of floating surfaces (menus, popovers, the skipped-items panel).

---

## 5. Space, size and shape

| Token | Value |
| --- | --- |
| Spacing scale | 4, 8, 12, 16, 24, 32, 48 px |
| `--radius-sm` | 4 px: badges, focus ring corners, tooltips |
| `--radius-md` | 6 px: buttons, cards, thumbnail boxes, inputs |
| `--radius-lg` | 8 px: menus, popovers, banners |
| `--radius-xl` | 12 px: welcome card |
| Toolbar height | 48 px |
| Tree row height | 28 px, indent 16 px per level |
| Button height | 32 px (icon buttons 32 × 32) |
| Minimum hit target | 24 × 24 px (WCAG 2.2 AA); 32 px preferred |
| Card min width / gap | 168 px / 8 px (spec 9.5) |
| Viewer nav buttons | 48 px circle, 96 px tall hit zone, 16 px from the edge |
| Focus ring | 2 px solid `--focus`, 2 px offset |
| Shadow | Only on menus and popovers: `0 4px 16px rgba(0, 0, 0, 0.24)`. Nothing else has a shadow. |

---

## 6. Icons

Use **Fluent UI System Icons** (`@fluentui/react-icons`, MIT licence), Regular style, 20 px in the toolbar and viewer, 16 px in the tree and on cards. They match Segoe UI and Windows 11 and are bundled, so they work offline. Use the variant with a plain stylesheet (`@fluentui/react-icons/headless`, collected in `src/features/ui/icons.ts`): the standard one adds styles while the page runs, which the content security policy blocks.

| Purpose | Icon |
| --- | --- |
| Folder / open folder | Folder, FolderOpen |
| Expand / collapse | ChevronRight, ChevronDown |
| Change root | FolderArrowRight (or FolderOpen) |
| Refresh | ArrowClockwise |
| More menu | MoreHorizontal |
| Video badge | Play (filled, 12 px) |
| Preview unavailable | ImageOff |
| Online only | Cloud |
| Skipped / warning | Warning |
| Error | ErrorCircle |
| Close | Dismiss |
| Previous / Next | ChevronLeft, ChevronRight |
| Zoom | ZoomIn, ZoomOut, ArrowReset |
| Edit, and the Cut and Compress tools | Edit, Cut, ArrowMinimize |
| Remove a section, Restore | Add, ArrowUndo (16 px) |
| Export folder, saved, failed | Folder, CheckmarkCircle, ErrorCircle |

Icon buttons always have an `aria-label` and a tooltip with the keyboard shortcut ("Next (→)").

---

## 7. Motion

| Token | Value | Use |
| --- | --- | --- |
| `--motion-fast` | 120 ms | Hover and pressed colour changes, chevron rotation |
| `--motion-base` | 160 ms | Menus and popovers fading in |
| `--ease` | `cubic-bezier(0.2, 0, 0, 1)` | All transitions |

- Thumbnails appear instantly when loaded. No fade: fades delay the paint that the performance targets measure.
- Carousel slides switch instantly. No slide or crossfade animation.
- The dialog opens with no animation so the preview is on screen in the first frame.
- Skeletons use a slow opacity pulse (0.6 to 1.0 over 1.2 s), never a moving gradient.
- With `prefers-reduced-motion: reduce`, all transitions and the skeleton pulse are off.

---

## 8. Screen structure

### 8.1 Welcome (no root chosen)

```
+--------------------------------------------------------------------+
|                                                                    |
|                     [icon]  Local Media Viewer                     |
|                                                                    |
|        Browse your photos and videos where they already are.       |
|      The app scans the folder you pick and all its subfolders.     |
|                     Your files are never changed.                  |
|                                                                    |
|                       [ Choose root folder ]                       |
|                                                                    |
+--------------------------------------------------------------------+
```

Centred welcome card, `--raised` background, `--radius-xl`, max width 480 px. The single primary button gets focus on load.

### 8.2 Dashboard

```
+--------------------------------------------------------------------------------+
| Photos / Trips / Beach      [Change root] [Refresh]  (o) Include subfolders     |
|                                          Scanning · 1,284 items found     [...] |
+---------------------+----------------------------------------------------------+
| v Photos            |  +-------+ +-------+ +-------+ +-------+ +-------+       |
|   > Family          |  |       | |       | |  >0:18| |       | |       |       |
|   v Trips           |  +-------+ +-------+ +-------+ +-------+ +-------+       |
|     [ Beach      ]  |  001.jpg   002.jpg   003.MOV   004.jpg   005.jpg         |
|     > Ski           |  Trips/B.. Trips/B.. Trips     Trips/B.. Trips/B..       |
|   ! Private         |                                                          |
|                     |  +-------+ +-------+ ...                                 |
+---------------------+----------------------------------------------------------+
   tree on --panel        grid on --bg, scrolls on its own
```

- Sorted by date, the date rail (8.6) stands at the right edge of the grid, in place of the scrollbar.
- Toolbar row on `--raised`. Breadcrumb on the left, actions in the middle, status text and the More menu on the right. Below 900 px width the status text moves to a second toolbar line.
- The tree panel (`--panel`) and the grid (`--bg`) are separated by tone alone. A 4 px drag handle between them is invisible until hovered, when it shows `--control-border` across its full height.
- The selected tree row (`[ Beach ]`) has the `--selected` background. Skipped folders (`! Private`) use `--text-muted` with a Warning icon, and `--text-2` while selected (contrast).

### 8.3 Grid card

```
+----------------------+
|                      |   thumbnail box: square, --thumb, --radius-md
|       [image]        |   image: object-fit contain
|               >0:18  |   video badge: bottom-right, 8 px inset
+----------------------+
 IMG_2041.jpg              body small, --text
 Trips/Beach               caption, --text-2 (recursive mode only)
```

| State | Look |
| --- | --- |
| Pending | Empty `--thumb` box with the skeleton pulse |
| Ready | Thumbnail image |
| Preview unavailable | `--thumb` box, centred ImageOff icon, "Preview unavailable" in caption `--text-2` |
| Video without thumbnail | `--thumb` box, centred Video icon, badge still shown |
| Online only | `--thumb` box, centred Cloud icon, "Online only" in caption `--text-2` |
| Hover | Thumbnail box lightens one step (`--raised`), filename turns `--text` |
| Focused | Focus ring around the thumbnail box |

### 8.4 Viewer

```
+--------------------------------------------------------------------------+
| IMG_2041.jpg                          100 of 12,450                 [X]  |  --viewer-bar
| Trips/Beach                                                              |
+--------------------------------------------------------------------------+
|                                                                          |
|  (<)                    [ photo or video, fitted ]                  (>)  |  --viewer-stage
|                                                                          |
+--------------------------------------------------------------------------+
|                      [-]   100%   [+]   [Reset]                          |  zoom bar, images only
+--------------------------------------------------------------------------+
```

- Full-viewport `<dialog>`. Top bar: filename (subtitle), folder (body small, `--viewer-text-2`), position centred (body, tabular numbers), Close on the right.
- Previous and Next are 48 px circular `--viewer-control` buttons, vertically centred. Disabled ones drop to 40% opacity and stay in place so the layout doesn't shift.
- The zoom bar shows only for images. Videos have their controls in the same place, on `--viewer-bar`: play, seek bar, time, mute, volume, speed, full screen.
- Speed: a text button, `1.5×` in body small with tabular numbers, at least 44 px wide. Its menu opens above it, aligned right: `--viewer-bar` with a full 1 px `--viewer-control-hover` outline, `--radius-lg` and `--shadow-popover`. Items in body small, a 16 px check before the speed in use, "Normal" for 1×.
- Seek bar and volume: 4 px track in `--control-border`, the part played in `--viewer-text`, a 12 px round knob. The part up to the pointer is `--viewer-text-2`. No blue (4.5). The clickable area is 32 px high.
- The preview above the seek bar: the picture with a 2 px `--viewer-text` outline on all sides and `--radius-md`, at most 240 × 180 px. Under it the time, as caption on `--badge-bg`.
- Loading shows a 24 px spinner centred on the stage, over the scaled thumbnail if one exists.
- Messages ("This video can't be played. The file may be damaged.") sit centred on the stage in body text with an icon, plus any action buttons below.

### 8.5 Banners and popovers

- Banners sit directly under the toolbar and span the grid area. Full tinted background (`--banner-info`, `--banner-warning`, `--banner-danger`), `--radius-lg`, 12 px padding, an icon on the left, message text, action buttons on the right, and a Dismiss button where the state allows.
- The skipped-items **Details** popover: `--raised` background, full `--divider` outline, shadow, max height 360 px with scroll, one row per item showing the mono relative path and the reason in `--text-2`.

### 8.6 Date rail and month headings

```
   grid            |
  +-------+  2024  |
  |       |    .   |   year: caption, --text-2, --text on hover
  +-------+  2023  |   month: 3 px dot, --text-muted
  001.jpg  [Mar 2022]  place in the list: filled label
  +-------+    .   |
  |       |  2021  |   pointer: outlined label with the month there
```

- 72 px wide, on `--bg` like the grid, without a line or a tone of its own.
- The label for the current place is `--bg` text on `--text`, `--radius-sm`. It is not blue (4.5).
- The label at the pointer is `--raised` with a full `--divider` outline.
- Numbers are tabular. Years keep 20 px distance, dots 6 px. The focus ring goes around the whole rail.
- Month headings in the grid, in date order only: the month in full with the year, `March 2002`, in Subtitle (16 / 22, 600) and `--text`, at the left edge of the cards. The row is 40 px high with 8 px below the text. No line, no background, not sticky.

### 8.7 Edit mode (spec 18)

```
+--------------------------------------------------------------------------+
| clip.mp4                                         [Cancel] [Save as...]   |  --viewer-bar
| Editing                                                                  |
+--------------------------------------------------------------------------+
|                         [ video, fitted ]                                |  --viewer-stage
+--------------------------------------------------------------------------+
| >  0:42 / 3:45  ======o===========================   vol   1x   [ ]      |  video controls
+--------------------------------------------------------------------------+
| [Cut] Compress                                                           |  tool bar
| [+ Remove a section]                          (o) Preview result         |  tool panel
|  #  Start     End      Length                 Cut mode                   |
|  1  [0:00.0]-[0:12.0]  0:12.0  Restore        (*) Exact                  |
|  2  [1:20.0]-[2:43.0]  1:23.0  Restore        ( ) Keep original quality  |
| [##|pictures|######|Removed|######|pictures##########################]   |  timeline
| Original 3:45 · Result 2:10                                       0:42   |
+--------------------------------------------------------------------------+
```

- **Top bar**: the name as in View mode, with "Editing" on the second line in place of the folder. No position. On the right **Cancel** (secondary) and **Save as…** (primary, the one blue button), which opens the export dialog. The View mode **Edit** button is a secondary button with the Edit icon, left of Close, in the same place for every video so the bar does not shift.
- **Stage**: the video alone, no Previous and Next. The video controls stay under it on `--viewer-bar`, as in View mode.
- **Edit area**: everything under the controls, on `--viewer-bar`, with 16 px side padding and 12 px between its parts. It is set apart from the stage by tone only. It takes at most half the window's height and scrolls beyond that, so the video stays in view at 200 % zoom.
- **Tool bar**: one tab per registered tool, icon and label, 32 px high, `--radius-md`. On the right of the same row, in body small and `--viewer-text-2`, the hint how to save. The selected tab has a `--viewer-control` background and `--viewer-text`; the others `--viewer-text-2`. No underline, no blue. `role="tablist"`.
- **Tool panel**: two columns, the list or field on the left, the settings on the right (340 px). Below 760 px of width the settings go under the list. About 150 px high, the section list scrolls inside it.
  - Section rows: 32 px, number in `--viewer-text-2`, start and end as 100 px inputs, length in `--viewer-text-2`, **Restore** as a text button. The selected section's row has a `--viewer-control` background. Headings above the columns in caption.
  - Inputs in the viewer: `--viewer-stage` fill, a 1 px `--control-border` outline on all sides, `--radius-md`, tabular numbers. A unit or extension (`MB`, `.mp4`) follows in `--viewer-text-2`.
  - Choices (cut mode, format) are radio buttons and a native select. A choice that is not available is shown at 55 % opacity with its reason under it in body small.
  - Warnings are banners (8.5) in the dark colours: `#3A2E12` with the warning icon in `#F0B44C`; errors `#4A1F1F` with the error icon in `#FF9B9B`. The viewer sets these itself, as it does for `--banner-info`.
  - Compress figures: a table with the labels in `--viewer-text-2` and two columns, Original and Result, in tabular numbers. Compression as "94 % smaller".
- **Timeline**: the picture strip 48 px high across the full width, `--radius-md`, on `--viewer-stage` until pictures arrive.
  - Removed sections: `rgba(0, 0, 0, 0.66)` over the pictures, with "Removed" in caption on `--badge-bg` in the middle when it fits. The selected section has a 2 px `--viewer-text` outline inside its edges.
  - Handles: 8 px wide, 4 px taller than the strip at top and bottom, `--viewer-text` with a short dark grip line, 3 px corners. The hit area is 24 px wide.
  - Playhead: a 2 px `--viewer-text` line with a 12 px dot above the strip.
  - Where a copied part will start (Keep original quality): a 2 px `--viewer-text-2` line at that keyframe.
  - The time under the pointer as in the seek bar preview (8.4). Under the strip, in body small and `--viewer-text-2`: "Original 3:45 · Result 2:10" on the left, the playhead time on the right.
- **Dialogs** (export, discard): native modal `<dialog>` over a `rgba(0, 0, 0, 0.55)` scrim. `--viewer-bar` with a full 1 px `--viewer-control-hover` outline, `--radius-lg`, `--shadow-popover`, 20 px padding, 16 px between parts. Title in subtitle. Buttons on the right, the primary last.
  - Save as: Format, Folder (Folder icon, the label, **Change folder**), Name with the extension after it. Then "Result 2:10 · About 25 MB · About 3 minutes" in body small and any warnings. **Cancel** and **Save**. Problems with the name or folder show under that field in body small with the error icon.
  - Running: the title "Saving clip (edited).mp4", an 8 px progress bar (`--viewer-control-hover` track, `--viewer-text` fill, not blue), "Elapsed 0:42 · About 1:10 left" and the percent, **Cancel export**.
  - Done: CheckmarkCircle and "Saved as clip (edited).mp4 in Trips/Beach", **Done**. Failed: "The video couldn't be saved", the reason as an error banner, **Close** and **Try again**.
  - Discard: "Discard your changes?", **Discard** (secondary) and **Keep editing** (primary, focused). 400 px wide.

---

## 9. Components

| Component | Spec |
| --- | --- |
| Primary button | `--accent` fill, `--on-accent` text, 32 px, `--radius-md`, 12 px side padding. One per screen at most: Choose root folder, Load it. |
| Secondary button | Transparent fill, 1 px `--control-border` outline on all sides, `--text` label. Change root, Refresh, Retry. |
| Icon button | 32 × 32, transparent, hover `--raised` (dashboard) or `--viewer-control-hover` (viewer). |
| Switch | 36 × 20 track. Off: `--control-border` outline. On: `--accent` fill with white knob. Label on the right. |
| Breadcrumb | Each segment is a text button (body small, `--text-2`, hover `--text`). Separator `/` in `--text-muted`. The last segment is `--text`, not clickable. Overflowing middle segments collapse into a `…` menu. |
| Tree row | 28 px. Chevron button (16 px), folder icon, name. Hover `--raised`, selected `--selected`. |
| Status text | Body small, `--text-2`, tabular numbers. A small spinner precedes it while scanning; a `--success` dot appears for 3 s when the scan completes. |
| Empty state | Centred in the grid: 32 px icon in `--text-muted`, subtitle text, optional secondary button. |
| Tooltip | `--raised`, `--radius-sm`, caption text, 500 ms delay, includes the shortcut. |

---

## 10. Voice and wording

- Sentence case everywhere: "Choose root folder", "Include subfolders".
- Use plain words: "folder" not "directory", "items" for photos and videos together, "preview" for thumbnails in user text.
- Say what happened, then what to do. Two short sentences at most.
- No exclamation marks, no "Oops", no blame ("you", "invalid"), no emojis.
- Numbers through `Intl.NumberFormat` (12,450) and plurals through `Intl.PluralRules` ("1 item", "2 items").
- Durations `m:ss`, or `h:mm:ss` from an hour.

| Situation | Text |
| --- | --- |
| Welcome | "Browse your photos and videos where they already are. The app scans the folder you pick and all its subfolders. Your files are never changed." |
| Picker open | "Waiting for folder selection…" |
| Scanning | "Scanning · 1,284 items found" |
| Done | "12,450 items · 830 online only · 3 skipped" |
| Dates not read yet | "Reading dates · 12,000 of 30,000" |
| Dates failed | "Dates couldn't be read. Refresh to try again." |
| Empty, scanning | "Scanning… no media found here yet" |
| Empty, done | "No media found" |
| Empty, direct only | "No media found in this folder" + **Include subfolders** |
| Root unreadable | "This folder can't be opened. Check that it still exists and that you have access." |
| Network folder | "Network folders aren't supported yet. Choose a folder on this PC or an attached drive." |
| File unavailable | "This file is unavailable. It may have been moved or the drive disconnected." |
| Video unsupported | "This browser cannot play this video" |
| Video needs FFmpeg | "This browser cannot play this video. Install FFmpeg to watch it here." |
| Video damaged | "This video can't be played. The file may be damaged." |
| Video copy-protected | "This video is copy-protected and can't be played here." |
| Sound without a picture | "This file has sound but no picture." |
| Online only | "This file is stored online only. Make it available offline in OneDrive to view it." |
| Other tab | "The folder was changed in another tab." + **Load it** |
| Refresh restore | "Looking for Trips/Beach…" then, if gone, "The folder Trips/Beach no longer exists." |
| Worker stopped | "Indexing service stopped. Restart the app." |
| Edit unavailable | Title of the disabled **Edit**: "Editing needs FFmpeg", or the reason the video can't play (10.8) |
| Edit top bar | "Editing", **Cancel** and **Save as…** |
| Save hint | "Choose Save as… to save the result as a new video. The original stays as it is." |
| Cut summary | "Original 3:45 · Result 2:10" |
| No sections | "Nothing removed yet." |
| Section times | "Enter a time like 1:05.5.", "Enter a time between 0:00.0 and 3:45.0.", "The end must be after the start.", "At least one second of the video must remain.", "At most 100 sections can be removed." |
| Copy not possible | "Only for removing the start or the end. Removing a part in the middle needs Exact.", "Not possible with a target size.", "Not possible for this type of file." |
| Target size help | "1 MB is 1,000,000 bytes. Leave empty for no target.", and for other text "Enter a size in MB, for example 25." |
| Save dialog | "Save as", **Cancel** and **Save**. A name that is taken: "A file with this name already exists." with **Use “clip (edited 2).mp4”** |
| Export estimate | "Result 2:10 · About 25 MB · About 3 minutes" |
| Long export | "Saving will take about 3 hours. A smaller picture (Compress) or another format may be faster." |
| Saving | "Saving clip (edited).mp4", "Elapsed 0:42 · About 1:10 left" |
| Stop saving | **Stop saving**, then "Stop saving?", "The unfinished file is deleted." with **Stop** and **Keep saving** (focused) |
| Saved | "Saved as clip (edited).mp4 in Trips/Beach" |
| Save failed | "The video couldn't be saved" and the reason: "The original has changed or is no longer there.", "The video can't be saved in this folder. Choose a folder on this PC.", "There isn't enough free space on this drive.", "The video couldn't be made. Try another format.", "The app stopped while saving. Try again." |
| Discard | "Discard your changes?" with **Discard** and **Keep editing** |

---

## 11. Accessibility

- Text contrast at least 4.5:1, focus rings and control borders at least 3:1 (section 4.4).
- Every interactive element shows the focus ring on keyboard focus (`:focus-visible`), never removed.
- Roles: tree `role="tree"`, grid `role="grid"` with roving tabindex, switch `role="switch"`, date rail `role="slider"`, viewer is a native modal `<dialog>` with a polite live region (spec 9.3, 9.5, 10.1).
- Information never relies on colour alone: skipped folders, online-only cards and errors all carry an icon and text.
- Layout holds at 200% browser zoom: the grid drops to fewer columns and the toolbar wraps.
- Windows High Contrast (`forced-colors: active`): rely on system colours, keep focus rings and selected rows visible with `outline` rather than background only. The switch uses `Highlight` and `ButtonText`, cards and banners get a thin frame on all sides, and primary buttons a `ButtonText` border. In Edit mode the chosen tab and section row get the `Highlight` outline, timeline handles and the playhead are drawn in `CanvasText`, and removed sections are framed.

---

## 12. CSS tokens

Put this in `src/app/tokens.css` and import it once in the root layout.

```css
:root {
  color-scheme: light dark;

  --font-text: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  --font-display: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
  --font-mono: "Cascadia Mono", Consolas, ui-monospace, monospace;

  --radius-sm: 4px;
  --radius-md: 6px;
  --radius-lg: 8px;
  --radius-xl: 12px;
  --shadow-popover: 0 4px 16px rgba(0, 0, 0, 0.24);
  --motion-fast: 120ms;
  --motion-base: 160ms;
  --ease: cubic-bezier(0.2, 0, 0, 1);

  /* light */
  --bg: #F4F4F4;
  --panel: #FFFFFF;
  --raised: #FFFFFF;
  --hover: #EFEFEF;
  --thumb: #E8E8E8;
  --divider: #E2E2E2;
  --control-border: #8C8C8C;
  --text: #1A1A1A;
  --text-2: #525252;
  --text-muted: #6B6B6B;
  --accent: #2F6BEA;
  --accent-hover: #2559C9;
  --accent-pressed: #1F4DB0;
  --on-accent: #FFFFFF;
  --accent-text: #1F5BD6;
  --selected: #DCE7FD;
  --focus: #1F5BD6;
  --success: #1C7A4A;
  --warning: #8A5A00;
  --danger: #C42B2B;
  --banner-info: #DCE7FD;
  --banner-warning: #FFF4DB;
  --banner-danger: #FDE7E7;

  /* viewer, same in both themes */
  --viewer-stage: #0B0B0B;
  --viewer-bar: #161616;
  --viewer-control: #262626;
  --viewer-control-hover: #333333;
  --viewer-text: #F2F2F2;
  --viewer-text-2: #B3B3B3;
  --viewer-focus: #7AA7FF;
  --badge-bg: rgba(0, 0, 0, 0.72);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #141414;
    --panel: #1C1C1C;
    --raised: #262626;
    --hover: #262626;
    --thumb: #2B2B2B;
    --divider: #2E2E2E;
    --control-border: #737373;
    --text: #EDEDED;
    --text-2: #A8A8A8;
    --text-muted: #8F8F8F;
    --accent-text: #7AA7FF;
    --selected: #1F3359;
    --focus: #7AA7FF;
    --success: #55C78F;
    --warning: #F0B44C;
    --danger: #FF7A7A;
    --banner-info: #1F3359;
    --banner-warning: #3A2E12;
    --banner-danger: #3B1B1B;
  }
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --motion-fast: 0ms;
    --motion-base: 0ms;
  }
}

body {
  margin: 0;
  font: 400 14px/20px var(--font-text);
  color: var(--text);
  background: var(--bg);
}

:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
```
