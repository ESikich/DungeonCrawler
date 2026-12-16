// CRT Shader Implementation (moved from index.html)
class CRTShader {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');

    if (!this.gl) {
      console.warn('WebGL not supported, falling back to CSS effects');
      return;
    }

    this.initShaders();
    this.initBuffers();
    this.setupTexture();

    // The canvas's size on the page, measured again only when it changes:
    // asking every frame made the browser lay the page out every frame.
    this.fitted = null;
    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => { this.fitted = null; });
      this.resizeObserver.observe(canvas);
    }
    window.addEventListener('resize', () => { this.fitted = null; });

    // All effects on by default
    this.settings = {
      scanlines: true,
      curvature: true,
      glow: true,
      noise: true,
      blur: 1.0,          // softening, in CSS pixels as shown (what CSS blur(1px) used to do)
      brightness: 1.3,
      contrast: 1.0,
      saturation: 1.3
    };
  }

  setOutdoors(outdoors) {
    this.settings.glow = !outdoors;
    this.settings.brightness = outdoors ? 1.08 : 1.3;
    this.settings.saturation = outdoors ? 1.12 : 1.3;
  }

  initShaders() {
    const vertexShaderSource = `
      attribute vec4 aVertexPosition;
      attribute vec2 aTextureCoord;
      varying vec2 vTextureCoord;

      void main() {
        gl_Position = aVertexPosition;
        vTextureCoord = aTextureCoord;
      }
    `;

    const fragmentShaderSource = `
      // highp where there is one: a phone's mediump (16-bit) can't count
      // hundreds of scanlines down the screen without them breaking up.
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      #else
      precision mediump float;
      #endif
      varying vec2 vTextureCoord;
      uniform sampler2D uSampler;
      uniform float uTime;
      uniform bool uScanlines;
      uniform bool uCurvature;
      uniform bool uGlow;
      uniform bool uNoise;
      uniform float uBrightness;
      uniform float uContrast;
      uniform float uSaturation;
      uniform vec2 uTexel;     // one source pixel, in texture coordinates
      uniform float uBlur;     // Gaussian sigma in source pixels (0 = sharp)
      uniform float uScanLines; // scanlines from top to bottom (see scanlineCount)

      // The game picture softened like a CRT's beam: a 5x5 Gaussian around uv.
      vec4 softened(vec2 uv) {
        if (uBlur <= 0.0) return texture2D(uSampler, uv);
        vec4 sum = vec4(0.0);
        float total = 0.0;
        float k = -0.5 / (uBlur * uBlur);
        for (int y = -2; y <= 2; y++) {
          for (int x = -2; x <= 2; x++) {
            vec2 d = vec2(float(x), float(y));
            float w = exp(dot(d, d) * k);
            sum += texture2D(uSampler, uv + d * uTexel) * w;
            total += w;
          }
        }
        return sum / total;
      }

      vec2 curve(vec2 uv) {
        if (!uCurvature) return uv;
        uv = uv * 2.0 - 1.0;
        vec2 offset = abs(uv.yx) / vec2(6.0, 4.0);
        uv = uv + uv * offset * offset;
        uv = uv * 0.5 + 0.5;
        return uv;
      }

      float random(vec2 st) {
        return fract(sin(dot(st.xy, vec2(12.9898,78.233))) * 43758.5453123);
      }

      void main() {
        vec2 uv = curve(vTextureCoord);

        // Softened first, so the scanlines and noise below stay crisp.
        vec4 base = softened(uv);
        vec4 color = base;

        // brightness/contrast
        color.rgb = ((color.rgb - 0.5) * uContrast + 0.5) * uBrightness;

        // saturation (note: >1 boosts saturation)
        float gray = dot(color.rgb, vec3(0.299, 0.587, 0.114));
        color.rgb = mix(vec3(gray), color.rgb, uSaturation);

        // scanlines: a slight dimming plus a faint phosphor-green band,
        // each line a whole number of screen pixels tall.
        if (uScanlines) {
          float s = sin(uv.y * uScanLines * 6.2831853);
          float band = smoothstep(-0.4, 0.4, s);   // near square, edges smoothed
          color.rgb -= s * 0.04;
          color.rgb = mix(color.rgb, vec3(0.0, 1.0, 0.255), 0.1 * band);
        }

        // glow: a little of the softened picture added back
        if (uGlow) {
          color.rgb += base.rgb * 0.1;
        }

        // noise
        if (uNoise) {
          float n = random(uv + uTime) * 0.05;
          color.rgb += n;
        }

        // vignette
        vec2 vigUV = vTextureCoord;
        vigUV *= 1.0 - vigUV.yx;
        float vignette = vigUV.x * vigUV.y * 15.0;
        vignette = pow(vignette, 0.25);
        color.rgb *= vignette;

        // edge fade
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
          color = vec4(0.0);
        }

        gl_FragColor = color;
      }
    `;

    this.shaderProgram = this.createShaderProgram(vertexShaderSource, fragmentShaderSource);
    this.programInfo = {
      attribLocations: {
        vertexPosition: this.gl.getAttribLocation(this.shaderProgram, 'aVertexPosition'),
        textureCoord: this.gl.getAttribLocation(this.shaderProgram, 'aTextureCoord'),
      },
      uniformLocations: {
        uSampler: this.gl.getUniformLocation(this.shaderProgram, 'uSampler'),
        uTime: this.gl.getUniformLocation(this.shaderProgram, 'uTime'),
        uScanlines: this.gl.getUniformLocation(this.shaderProgram, 'uScanlines'),
        uCurvature: this.gl.getUniformLocation(this.shaderProgram, 'uCurvature'),
        uGlow: this.gl.getUniformLocation(this.shaderProgram, 'uGlow'),
        uNoise: this.gl.getUniformLocation(this.shaderProgram, 'uNoise'),
        uBrightness: this.gl.getUniformLocation(this.shaderProgram, 'uBrightness'),
        uContrast: this.gl.getUniformLocation(this.shaderProgram, 'uContrast'),
        uSaturation: this.gl.getUniformLocation(this.shaderProgram, 'uSaturation'),
        uTexel: this.gl.getUniformLocation(this.shaderProgram, 'uTexel'),
        uBlur: this.gl.getUniformLocation(this.shaderProgram, 'uBlur'),
        uScanLines: this.gl.getUniformLocation(this.shaderProgram, 'uScanLines'),
      },
    };
  }

  createShaderProgram(vertexSource, fragmentSource) {
    const vertexShader = this.createShader(this.gl.VERTEX_SHADER, vertexSource);
    const fragmentShader = this.createShader(this.gl.FRAGMENT_SHADER, fragmentSource);

    const shaderProgram = this.gl.createProgram();
    this.gl.attachShader(shaderProgram, vertexShader);
    this.gl.attachShader(shaderProgram, fragmentShader);
    this.gl.linkProgram(shaderProgram);

    if (!this.gl.getProgramParameter(shaderProgram, this.gl.LINK_STATUS)) {
      console.error('Unable to initialize shader program:', this.gl.getProgramInfoLog(shaderProgram));
      return null;
    }
    return shaderProgram;
  }

  createShader(type, source) {
    const shader = this.gl.createShader(type);
    this.gl.shaderSource(shader, source);
    this.gl.compileShader(shader);
    if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
      console.error('Error compiling shader:', this.gl.getShaderInfoLog(shader));
      this.gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  initBuffers() {
    // Fullscreen quad (triangle strip)
    const positions = [
      -1.0,  1.0,
       1.0,  1.0,
      -1.0, -1.0,
       1.0, -1.0,
    ];
    this.positionBuffer = this.gl.createBuffer();
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.positionBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array(positions), this.gl.STATIC_DRAW);

    const textureCoords = [
      0.0, 0.0,
      1.0, 0.0,
      0.0, 1.0,
      1.0, 1.0,
    ];
    this.textureCoordBuffer = this.gl.createBuffer();
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.textureCoordBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array(textureCoords), this.gl.STATIC_DRAW);
  }

  setupTexture() {
    this.texture = this.gl.createTexture();
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.NEAREST);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.NEAREST);
  }

  // The shader canvas drawn at the screen's own pixels, so nothing rescales
  // it (a stretched canvas gives uneven scanlines). Capped for huge screens.
  fitToScreen() {
    const dpr = window.devicePixelRatio || 1;
    if (this.fitted && this.fitted.dpr === dpr) return;
    const cssW = this.canvas.clientWidth, cssH = this.canvas.clientHeight;
    if (!cssW || !cssH) return;
    // (Without a ResizeObserver to say when it changes, measured every frame.)
    this.fitted = this.resizeObserver ? {dpr} : null;
    let w = cssW * dpr, h = cssH * dpr;
    const cap = Math.min(1, Math.sqrt(CRTShader.MAX_PIXELS / (w * h)));
    w = Math.round(w * cap); h = Math.round(h * cap);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.scanLines = CRTShader.scanlineCount(cssH, dpr);
  }

  // How many scanlines fit the screen: about a 240-line set's worth, but
  // each at least 2.5 CSS px tall so they stay visible on dense phone
  // screens, and a whole number of device pixels so every line matches.
  static scanlineCount(cssHeight, dpr) {
    const device = cssHeight * dpr;
    const period = Math.max(3, Math.round(Math.max(device / 240, 2.5 * dpr)));
    return device / period;
  }

  render(sourceCanvas) {
    if (!this.gl || !this.shaderProgram) return;
    this.fitToScreen();

    // Update texture with source canvas
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
    try {
      this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA, this.gl.RGBA, this.gl.UNSIGNED_BYTE, sourceCanvas);
    } catch (error) {
      console.warn('Disabling WebGL CRT shader because the game canvas cannot be copied:', error);
      return false;
    }

    // Set viewport
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);

    // Use shader
    this.gl.useProgram(this.shaderProgram);

    // Uniforms
    this.gl.uniform1f(this.programInfo.uniformLocations.uTime, Date.now() * 0.001);
    this.gl.uniform1i(this.programInfo.uniformLocations.uScanlines, this.settings.scanlines);
    this.gl.uniform1i(this.programInfo.uniformLocations.uCurvature, this.settings.curvature);
    this.gl.uniform1i(this.programInfo.uniformLocations.uGlow, this.settings.glow);
    this.gl.uniform1i(this.programInfo.uniformLocations.uNoise, this.settings.noise);
    this.gl.uniform1f(this.programInfo.uniformLocations.uBrightness, this.settings.brightness);
    this.gl.uniform1f(this.programInfo.uniformLocations.uContrast, this.settings.contrast);
    this.gl.uniform1f(this.programInfo.uniformLocations.uSaturation, this.settings.saturation);
    this.gl.uniform2f(this.programInfo.uniformLocations.uTexel, 1 / sourceCanvas.width, 1 / sourceCanvas.height);
    // The blur is set in CSS pixels on screen; turn that into source pixels.
    const shown = this.canvas.clientWidth || sourceCanvas.width;
    this.gl.uniform1f(this.programInfo.uniformLocations.uBlur, this.settings.blur * sourceCanvas.width / shown);
    this.gl.uniform1f(this.programInfo.uniformLocations.uScanLines, this.scanLines || 240);

    // Texture binding
    this.gl.activeTexture(this.gl.TEXTURE0);
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
    this.gl.uniform1i(this.programInfo.uniformLocations.uSampler, 0);

    // Attributes
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.positionBuffer);
    this.gl.vertexAttribPointer(this.programInfo.attribLocations.vertexPosition, 2, this.gl.FLOAT, false, 0, 0);
    this.gl.enableVertexAttribArray(this.programInfo.attribLocations.vertexPosition);

    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.textureCoordBuffer);
    this.gl.vertexAttribPointer(this.programInfo.attribLocations.textureCoord, 2, this.gl.FLOAT, false, 0, 0);
    this.gl.enableVertexAttribArray(this.programInfo.attribLocations.textureCoord);

    // Draw
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }
}

// The most pixels the shader canvas gets (about 2560 x 1440).
CRTShader.MAX_PIXELS = 3.7e6;

// Initialize CRT effects when the page loads
window.addEventListener('load', function () {
  const gameCanvas   = document.getElementById('gameCanvas');
  const shaderCanvas = document.getElementById('crtShaderCanvas');
  const crtScreen    = document.getElementById('crtScreen');

  if (!gameCanvas || !shaderCanvas) return;

  function useCssCrtCurve() {
    shaderCanvas.style.display = 'none';
    if (crtScreen) {
      crtScreen.classList.remove('webgl-crt');
      crtScreen.classList.add('css-crt-curve');
    }
  }

  // Made the first time it's needed. On the handheld too: measured on a
  // phone, it holds 60 fps there, rain and snow included.
  let crtShader = null;
  function start() {
    try {
      crtShader = new CRTShader(shaderCanvas);
      if (crtShader.gl) return true;
    } catch (e) {
      console.warn('Failed to initialize WebGL CRT shader:', e);
    }
    useCssCrtCurve();
    console.log('Using CSS-based CRT effects');
    return false;
  }

  (function renderCRT() {
    if (!crtShader && !start()) return;
    shaderCanvas.style.display = 'block';
    // The shader draws the scanlines; the CSS ones are the fallback's.
    if (crtScreen) crtScreen.classList.add('webgl-crt');
    if (Game.state) crtShader.setOutdoors(Game.Areas.outdoors());
    // The softening, as set in the dev panel (Game.Display).
    if (Game.Display) crtShader.settings.blur = Game.Display.settings.blur;
    if (!Game.Perf.skip.crt) {
      // The upload waits for the game canvas's pending drawing, so this
      // section can include GPU work queued by the renderer.
      const t = Game.Perf.begin();
      const ok = crtShader.render(gameCanvas);
      Game.Perf.end('crt', t);
      if (ok === false) {
        useCssCrtCurve();
        return;
      }
    }
    requestAnimationFrame(renderCRT);
  })();
});
