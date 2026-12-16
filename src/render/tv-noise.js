window.addEventListener('load', function() {
  const canvas = document.getElementById('noiseCanvas');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // The static is one tile of random pixels made once, larger than the
  // canvas. Every frame shows it at a random whole-pixel offset, flipped at
  // random: about 262,000 different frames, and since every pixel of the
  // tile is independent, any two of them look unrelated. (Filling the canvas
  // with fresh random pixels every frame cost more than drawing the game.)
  const TILE = 256;
  const tile = document.createElement('canvas');
  tile.width = tile.height = TILE;
  const tileCtx = tile.getContext('2d');
  const image = tileCtx.createImageData(TILE, TILE);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = Math.random() * 255;
    data[i + 1] = Math.random() * 255;
    data[i + 2] = Math.random() * 255;
    data[i + 3] = Math.random() < 0.24 ? 38 : 0;
  }
  tileCtx.putImageData(image, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');

  function renderNoise() {
    const w = canvas.width, h = canvas.height;
    const flipX = Math.random() < 0.5 ? -1 : 1;
    const flipY = Math.random() < 0.5 ? -1 : 1;
    const ox = Math.floor(Math.random() * TILE);
    const oy = Math.floor(Math.random() * TILE);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // Flip about the canvas, then slide the tile under it.
    ctx.setTransform(flipX, 0, 0, flipY, flipX < 0 ? w : 0, flipY < 0 ? h : 0);
    ctx.translate(-ox, -oy);
    ctx.fillStyle = pattern;
    ctx.fillRect(ox, oy, w, h);
    requestAnimationFrame(renderNoise);
  }

  // Only without the WebGL CRT shader, which draws its own static (and only
  // on the frames the game draws). It isn't known to work until its first
  // frame, so the static waits a moment and starts if it's still needed.
  let running = false;
  Game.TvNoise = {
    start() {
      if (running) return;
      running = true;
      canvas.style.display = '';
      renderNoise();
    }
  };
  setTimeout(() => {
    if (!document.getElementById('crtScreen')?.classList.contains('webgl-crt')) Game.TvNoise.start();
  }, 1500);
});
