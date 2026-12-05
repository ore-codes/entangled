# Entangled
## Creative design by [ore.codes](https://ore.codes)

A multi-window browser piece about entanglement. Every browser window holds one orb, printed in one ink on the same sheet of paper. Open a second window, set it beside the first, and the two orbs reach across the gap: a twisted pair of filaments carries ink from each orb to the other, and their nuclei start to share colour.

!["Entangled" in action](entangled.gif "\"Entangled\" in action")

### The idea

The windows are not separate scenes. They are lenses on one sheet that is as large as your desktop. Each window draws the whole sheet through a camera cut to its own position on screen, so an orb, a filament or a fibre in the paper sits at the same place on your monitor whichever window you look through. Overlap two windows and the overlapping area shows the same picture in both.

The look borrows from risograph printing. Each window gets its own spot ink (ultramarine, vermilion, viridian, marigold and so on), dots overprint by multiplying onto warm paper, and every ink drum sits a fraction of a pixel off register.

### What it does

1. **Shared screen space**: orbs and filaments are placed in desktop pixels, so they line up across window edges and through overlaps.
2. **Entanglement**: every pair of open windows is joined by a double helix. One strand carries the first orb's ink outwards, the other carries the second orb's ink back.
3. **Overprinted nuclei**: each nucleus mixes the inks of every orb on the plate. When windows join or leave, dots change ink one by one.
4. **Detanglement**: closing or minimising a window sends a goodbye. Its filaments snap back into the orbs and its orb comes apart. A window that stops answering for three seconds is let go the same way.
5. **Alone on the plate**: a single window shows its orb reaching out with two feelers, looking for a partner.
6. **Observation disturbs it**: the pointer parts the dots it passes over, and other windows see the disturbance too.
7. **Sound (off by default)**: each window hums one note chosen by its ink. Several windows together make a chord.

### Controls

| Key | Action |
|---|---|
| `N` | Open another window beside this one |
| `S` | Sound on / off |
| `H` | Hide or show the notes (for clean recordings) |

`prefers-reduced-motion` is respected: the orbs hold still in their rest pose and the pointer no longer disturbs them.

### Run it locally

It is a static site with no build step. Any static server works, for example:

```sh
python -m http.server 8000
# or
npx serve .
```

Then open `http://localhost:8000` and press **Open another window** (or `N`). Windows must share an origin to find each other, and browsers block pop-ups that are not started by a click, so use the button rather than a script.

### Files

- `index.html`: markup for the plate and its notes
- `css/entangled.css`: type, colour, layout and interface motion
- `js/main.js`: shared space, window discovery, orbs, filaments and the notes
- `js/shaders.js`: GPU shaders for the orbs, filaments and paper
- `js/inks.js`: the ink set
- `js/voice.js`: the optional Web Audio drone

Built with [Three.js](https://threejs.org) (r187, loaded as an ES module from jsDelivr), the BroadcastChannel API for talking between windows, and `window.screenX` / `screenY` for placing each window on the sheet. Type is set in Newsreader and IBM Plex Mono from Google Fonts.

### Notes

- Chrome on Windows and macOS may mark a window as hidden when another window covers it completely. A fully covered window therefore detangles until it is uncovered.
- Positions come from the browser's own idea of where the window sits. Browser zoom other than 100% shifts the alignment between windows.

Inspired by ["Entangled" by Bjørn Staal](https://www.fxhash.xyz/vertex/entangled)
