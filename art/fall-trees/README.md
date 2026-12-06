# Fall tree art

Source art for the seasonal trees. The game does not load these files directly.

- `final/` is the art in use.
  - `coverage_colors.png` is the fall leaf sheet: 4 leaf stages across (full, 2/3, 1/3, bare) and 5 colours down (gold to crimson). It is copied to `tiles/tree_fall.png`, which `scripts/build-foliage-art.js` turns into `foliage-art.js`.
  - `foliage_ramps.png` holds the colour ramps. Its colours are typed into `foliage.js` as `SOURCE_RAMPS`.
  - `matrix.png` is an overview of every stage in every colour.
- `sources/` holds earlier drafts and inputs, including seasonal ground, litter and winter tree mockups for later seasons.
- `archive/` holds rejected iterations, kept for reference.

After changing the leaf sheet, copy it to `tiles/tree_fall.png` and run `node scripts/build-foliage-art.js`.
