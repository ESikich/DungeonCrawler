# Assets

All game art lives here, in three places:

- **`sprites/`** holds what the game loads at runtime, sorted by kind (`terrain/`, `monsters/`, `items/`, `npcs/`, and so on). Files are 32×32 PNGs named after the tile, monster or character they draw, in camelCase (`caveTroll.png`). `renderer.js` loads them by path. `portraits/` is the exception: 128×128 pictures of characters for their dialogs, named like their sprite (`portraits/angler.png` goes with `npcs/angler.png`, Old Nils). `portraits/hero.png` is the hero, shown on the right of a dialog and mirrored to face whoever is talking; draw portraits facing right. Animated sprites are strips of 32×32 frames side by side: `items/campfire.png` is 8 frames (256×32), played by `renderCampfires` in `renderer.js`. Entity sprites can be strips too: `player/heroIdle.png` is the hero's 8-frame idle, looped by `renderEntityImage`, with `player/heroIdleUp.png` (from behind) and `player/heroIdleDown.png` (from the front) used after a step up or down. `player/heroWalk.png`, `player/heroWalkUp.png` and `player/heroWalkDown.png` are walking right, away from and toward the camera, 8 frames for two steps, played as the hero glides from tile to tile (`walk.js`). Side views are drawn facing right and mirrored when the character faces left. Item sprites in `items/` take the item's `sprite` name; `potionBottle.png`, `elixirFlask.png`, `scroll.png` and `relic.png` are drawn in greys and tinted with each item's own colour in the game (an item's `tint`), so one drawing serves every potion, elixir, scroll and relic. Fish are named by their species id in `fishing-catch.js` (`largemouth.png`, `muskie.png`): `fish/` holds 32×32 ones, the pack icon for a fish's raw fillets, and `fishLarge/` 64×64 ones, shown at twice their size when a fish is caught. `lures/` holds the tackle box's bait and lures, named by their id in `tackle.js` (`worm.png`, `topwater.png`), shown in the menu and on lures lying on the ground. `tests/items.test.js` checks that every sprite an item names exists.
- **`fonts/`** holds the game's font, `azeretMono/AzeretMono-Variable.ttf` (Azeret Mono, every weight in one file): monospace, with plain zeros (no slash or dot to read as an 8). It's under the SIL Open Font License: `OFL.txt` must stay beside it. `styles.css` declares it with `@font-face`, and all canvas text goes through `Game.font(px)` in `globals.js` (weight and size from `Game.Display`).
- **`source/`** holds art the game does not load: inputs to build scripts, and palettes or reference sheets that code was matched against. It is sorted by topic (`foliage/`), and names are camelCase too.

Rules:

- Commit art here as soon as the game uses it. Nothing should exist only in a download or temp folder.
- Keep only what is in use, or what is needed to rebuild something that is. Drafts and rejected versions don't go in. Git history keeps anything removed.
- Generated code stays next to the other scripts in the root, not here. If an asset feeds a build script, the script's header names it.

## source/foliage

| File | What it is | Used by |
|---|---|---|
| `treeFall.png` | Fall leaf sheet: 4 leaf stages across (full, 2/3, 1/3, bare) and 5 colours down (gold to crimson) | `scripts/build-foliage-art.js` → `foliage-art.js` |
| `foliageRamps.png` | The 16-step leaf colour ramps | Typed into `foliage.js` as `SOURCE_RAMPS` |
| `leafMatrix.png` | Every stage in every colour, for reference | — |

To update the fall leaves, edit `treeFall.png`, then run `node scripts/build-foliage-art.js`.
