# Entangled
## Creative design by [ore.codes](https://ore.codes)

A multi-window browser piece about entanglement. Every browser window holds one orb, printed in one ink on the same sheet of paper. Open a second window, set it beside the first, and the two orbs reach across the gap: a twisted pair of filaments carries ink from each orb to the other, and their nuclei start to share colour.

!["Entangled" in action](entangled.gif "\"Entangled\" in action")

### The idea

The windows are not separate scenes. They are lenses on one sheet that is as large as your desktop. Each window draws the whole sheet through a camera cut to its own position on screen, so an orb, a filament or a fibre in the paper sits at the same place on your monitor whichever window you look through. Overlap two windows and the overlapping area shows the same picture in both.

The look borrows from risograph printing. Each window gets its own spot ink (ultramarine, vermilion, viridian, marigold and so on), dots overprint by multiplying onto warm paper, and every ink drum sits a fraction of a pixel off register. A night print reverses the stock: pale versions of the same inks on warm charcoal card.

### What it does

1. **Shared screen space**: orbs and filaments are placed in desktop pixels, so they line up across window edges and through overlaps.
2. **Entanglement**: every pair of open windows is joined by a double helix. One strand carries the first orb's ink outwards, the other carries the second orb's ink back.
3. **Split-fountain nuclei**: each nucleus carries every ink on the plate, one latitude band per ink with a dithered seam between them, like a riso drum inked with several colours at once. The nucleus is printed with darken (day) or lighten (night) instead of multiply or screen, so with three to eight windows it stays clear and readable instead of turning to mud or glare. When windows join or leave, dots change ink one by one.
4. **Resting and detanglement**: closing a window sends a goodbye; its filaments snap back into the orbs and its orb comes apart. Hiding a window (minimised, behind another tab, or fully covered, which Chrome also reports as hidden) only rests it: it stays on the plate, printed faintly, until it comes back. A visible window that stops answering for three seconds is let go; a resting one gets 75 seconds, because browsers slow hidden windows down to a timer a minute.
5. **Alone on the plate**: a single window shows its orb reaching out with two feelers, looking for a partner.
6. **Observation disturbs it**: the pointer parts the dots it passes over, and other windows see the disturbance too.
7. **Sound (off by default)**: each window hums one note chosen by its ink. Several windows together make a chord.
8. **Plates you can share**: every composition comes from one plate number. The same plate always prints the same orbs, dust, filament twist, paper fibres and ink order.
9. **Night print**: light inks on dark stock, synced across every window on the plate.
10. **Clips**: record the canvas as a short looping video.

### Plates and parameters

| Parameter | What it does |
|---|---|
| `?plate=0427` | Seed for everything random: orb shapes and engraving, dust, filament phase, paper fibres, ink order and the plate number shown in the notes. Any whole number up to 99999999. |
| `?t=42` | Freezes the shared clock at 42 seconds (0 to 600) and lets every transition settle at once. Use it for stills. |
| `?clean` | Hides all interface: notes, crop marks, cursor. Only the sheet is left, for capture. |
| `?print=night` / `?print=day` | Starts this window on that paper without saving the choice. |

Without `?plate` a window first asks the windows already open which plate they are on and joins the oldest window's plate. If no one answers, it picks a random plate. Either way the plate is written into the address bar (`history.replaceState`), so the address can be copied at any time, or use **Copy link** in the notes. Windows opened with **Open another window** keep the whole address, so they inherit the plate and any `?clean` or `?t`.

Each plate has its own channel. Windows opened on different plates are separate sheets and never entangle.

A frozen still (`?plate=0427&t=42`) is identical every time for a window of the same size at the same place on screen. Move the window and you see a different part of the same sheet, which is the point of the piece.

### Night print

Press `D` or use **Night print** in the notes. The first visit follows the system's light or dark setting; a choice made with `D` is remembered in `localStorage` and sent to every window on the plate. On night paper the shell and filaments are screened on (light adds to dark, never past white) and the nucleus uses lighten.

### Recording a clip

Press `R` or use **Record a clip**. The window records ten seconds of its own canvas and downloads it as `entangled-plate-0427-<ink>.mp4` (or `.webm` where the browser cannot record MP4, as in Firefox). The notes are not part of the canvas, so they are never in the clip. A small dot and a countdown show while it records, and the tab title counts down too. The first clip in a window starts with a short "Preparing…" pause: a throwaway recording warms the video encoder, which otherwise tends to make the first clip too long or nearly empty.

For a loop, the last two and a half seconds cross-fade into the sheet as it was at the start, so the last frame matches the first. Measured on the canvas, the jump from last frame to first is smaller than one ordinary frame step. Video encoders add a little noise of their own at the cut; MP4 holds the loop better than WebM in Chrome.

From the console, or a capture script:

```js
const blob = await entangled.record({ seconds: 10 });
// options: seconds (1-120), fps (60), loop (true), download (false),
//          mimeType ('video/webm;codecs=vp9' etc.), bitrate (16000000)
```

For a portfolio video, open each window with `?plate=NNNN&clean`, arrange them, then call `entangled.record()` in one of them. `entangled.plate`, `entangled.url`, `entangled.print` and `entangled.setPrint('night')` are also available.

The window must stay visible while it records, since hidden windows stop drawing.

### Controls

| Key | Action |
|---|---|
| `N` | Open another window beside this one, on the same plate |
| `R` | Record a ten-second clip of the canvas |
| `D` | Night print on / off |
| `S` | Sound on / off |
| `H` | Hide or show the notes |

`prefers-reduced-motion` is respected: the orbs hold still in their rest pose and the pointer no longer disturbs them.

### Run it locally

It is a static site with no build step. Any static server works, for example:

```sh
python -m http.server 8000
# or
npx serve .
```

Then open `http://localhost:8000` and press **Open another window** (or `N`). Windows must share an origin to find each other, and browsers block pop-ups that are not started by a click or key press.

### Files

- `index.html`: markup for the plate and its notes
- `css/entangled.css`: type, colour, layout and interface motion
- `js/main.js`: shared space, window discovery, plates, orbs, filaments, night print, recording and the notes
- `js/shaders.js`: GPU shaders for the orbs, filaments and paper
- `js/inks.js`: the ink set, with night versions derived in OKLCH
- `js/seed.js`: plate numbers and the seeded random streams
- `js/voice.js`: the optional Web Audio drone
- `fonts/`: Newsreader (roman 400, italic 300 to 400, variable optical size) and IBM Plex Mono 400 as Latin-subset WOFF2, with their licences

Built with [Three.js](https://threejs.org) (r187, loaded as an ES module from jsDelivr), the BroadcastChannel API for talking between windows, and `window.screenX` / `screenY` for placing each window on the sheet. Type is set in [Newsreader](https://github.com/productiontype/Newsreader) and [IBM Plex Mono](https://github.com/IBM/plex), self-hosted from `fonts/`. Both are under the SIL Open Font License 1.1 (`fonts/OFL-Newsreader.txt`, `fonts/OFL-IBMPlexMono.txt`). The files are the Latin subsets served by Google Fonts.

### How windows find their place

Each window reads `screenX`, `screenY` and its outer and inner size every frame, and on a half-second timer while hidden, so moving or resizing a window moves its orb at once with no pointer needed. The offset of the page inside the browser frame (title bar, tabs, toolbar) is estimated from the difference between outer and inner size, then measured exactly whenever the pointer moves over the page. If the browser frame changes (a bookmarks bar appears, full screen), the last measurement is carried over as a correction until the pointer measures again.

Page zoom is handled in Chromium browsers: zoom is read from the ratio of outer to inner width (Chromium reports outer sizes in screen pixels and inner sizes in zoomed page pixels), checked against the pointer, and the scene is drawn in screen pixels so windows at different zoom levels still line up.

### Known limits

- Firefox reports every window measurement in zoomed pixels, so zoom cannot be detected there. Windows at the same zoom line up; windows at different zoom levels drift apart.
- With developer tools docked to the side of a window, the frame estimate can be a few pixels out until the pointer passes over the page.
- Across monitors with different scaling, browsers report positions inconsistently. Keep the windows on one screen.
- Hidden windows do not draw, so a clip must be recorded from a visible window. Safari on macOS was not available for testing; the WebKit build tested here on Windows has no MediaRecorder, so recording is switched off there.

Inspired by ["Entangled" by Bjørn Staal](https://www.fxhash.xyz/vertex/entangled)
