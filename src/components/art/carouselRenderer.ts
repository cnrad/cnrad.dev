// Draws the carousel: every card a textured quad, tilted and foreshortened in
// the vertex shader exactly as CSS would (`translateX() rotateY()` under a
// parent `perspective`), then a blur over the finished picture that deepens
// towards the sides.
//
// It only draws when asked. Nothing here animates on its own.

export type Card = {
  /** Which work this is. */
  index: number;
  /** Center, in canvas css px. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** rotateY, radians. */
  tilt: number;
  brightness: number;
  /** 0..1: the caption (and the scrim and hairline that go with it). */
  caption: number;
  /** 0..1: the glow under the card. */
  glow: number;
  /** The card itself is elsewhere (lifted into the focused view); only its glow is drawn. */
  absent: boolean;
  /** 0..1: the image fading in over the placeholder. */
  loaded: number;
};

export type CarouselFrame = {
  /** Canvas size in css px, and the device pixel ratio to draw at. */
  width: number;
  height: number;
  dpr: number;
  /** Back to front. */
  cards: Card[];
  /** The vanishing point, and the distance to the eye (CSS `perspective`). */
  eyeX: number;
  eyeY: number;
  perspective: number;
  /** Corner radius, px. */
  corner: number;
  /** Hairline around a captioned card: 0..1. */
  hairline: number;
  /**
   * The blur: none within `from` px of `center`, deepening to `sigma` (a
   * Gaussian sigma, px) at `to`. Null draws without it.
   */
  blur: { center: number; from: number; to: number; sigma: number } | null;
  /**
   * A glow under each card that is facing you, in that card's own colours. It
   * belongs to the card — it travels and tilts with it — and is as strong as
   * `Card.glow` says, so it fades as a card turns away.
   * `reach` is how far below the card's foot it extends, in px. Null draws
   * without it.
   */
  glow: { reach: number; strength: number } | null;
};

const VERTEX = `
attribute vec2 a_pos;

uniform vec4 u_card;   // center x, center y, width, height — canvas px
uniform vec2 u_tilt;   // cos, sin of the card's rotateY
uniform vec3 u_eye;    // vanishing point x, y; distance to the eye
uniform vec2 u_view;   // canvas size, css px

varying vec2 v_uv;

void main() {
  vec2 local = (a_pos - 0.5) * u_card.zw;
  // rotateY about the card's own center, then its place in the row.
  vec2 at = vec2(u_card.x + local.x * u_tilt.x, u_card.y + local.y);
  float z = -local.x * u_tilt.y;
  // CSS perspective: scale by d / (d - z) about the vanishing point. Done
  // through w, so the image foreshortens correctly across a tilted card.
  float w = (u_eye.z - z) / u_eye.z;
  vec2 from_eye = (at - u_eye.xy) / u_view * vec2(2.0, -2.0);
  vec2 eye = vec2(u_eye.x / u_view.x * 2.0 - 1.0, 1.0 - u_eye.y / u_view.y * 2.0);
  gl_Position = vec4(from_eye + eye * w, 0.0, w);
  v_uv = a_pos;
}
`;

const FRAGMENT = `
precision mediump float;

uniform sampler2D u_image;
uniform sampler2D u_label;
uniform vec4 u_crop;      // object-fit: cover — uv scale (xy) and offset (zw)
uniform float u_loaded;
uniform float u_bright;
uniform float u_caption;
uniform vec3 u_ground;
uniform vec2 u_size;      // the card's size, px
uniform vec2 u_corner;    // corner radius, and one device pixel — px
uniform float u_hairline;

varying vec2 v_uv;

void main() {
  vec3 color = mix(u_ground, texture2D(u_image, v_uv * u_crop.xy + u_crop.zw).rgb, u_loaded);
  color *= u_bright;
  if (u_caption > 0.0) {
    // Premultiplied: lay it over.
    vec4 label = texture2D(u_label, v_uv) * u_caption;
    color = color * (1.0 - label.a) + label.rgb;
  }

  // Rounded corners: distance to a rounded rectangle, negative inside.
  vec2 q = abs((v_uv - 0.5) * u_size) - (u_size * 0.5 - u_corner.x);
  float edge = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_corner.x;
  float inside = 1.0 - smoothstep(-u_corner.y, 0.0, edge);
  // A one-pixel hairline just inside the edge, as the focused card has.
  color = mix(color, vec3(0.64), u_hairline * step(-1.0, edge));

  gl_FragColor = vec4(color * inside, inside);
}
`;

// The glow under a card: a wider quad hung from the card's foot, in the card's
// own plane (same vertex shader, so it tilts and travels with the card). Its
// colour is the card's image, upside down, as a reflection would be: the light
// just under the card comes from the foot of the image.
//
// It reads a miniature of the image — a few dozen pixels, made once when the
// image loads — through a bicubic filter. Stretched over the glow that gives a
// perfectly smooth field of the image's colours: no pixels to see, however
// far it is enlarged.
const SWATCH = { width: 16, height: 12 };

const GLOW_FRAGMENT = `
precision mediump float;

uniform sampler2D u_swatch;
uniform vec4 u_shape;     // quad width / card width; tuck, reach, card height — px
uniform float u_strength;

varying vec2 v_uv;

const vec2 SIZE = vec2(${SWATCH.width}.0, ${SWATCH.height}.0);

// Bicubic (B-spline) lookup from four bilinear taps.
vec3 smooth_swatch(vec2 uv) {
  vec2 st = clamp(uv, 0.0, 1.0) * SIZE - 0.5;
  vec2 f = fract(st);
  vec2 i = st - f;
  vec2 w0 = f * (f * (-f + 3.0) - 3.0) + 1.0;
  vec2 w1 = f * f * (3.0 * f - 6.0) + 4.0;
  vec2 w2 = f * (f * (-3.0 * f + 3.0) + 3.0) + 1.0;
  vec2 w3 = f * f * f;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (w1 / g0 - 0.5 + i) / SIZE;
  vec2 h1 = (w3 / g1 + 1.5 + i) / SIZE;
  return (
    g0.y * (g0.x * texture2D(u_swatch, vec2(h0.x, h0.y)).rgb + g1.x * texture2D(u_swatch, vec2(h1.x, h0.y)).rgb) +
    g1.y * (g0.x * texture2D(u_swatch, vec2(h0.x, h1.y)).rgb + g1.x * texture2D(u_swatch, vec2(h1.x, h1.y)).rgb)
  ) / 36.0;
}

void main() {
  // Across: -1..1 over the card's own width (the quad runs wider).
  float across = (v_uv.x - 0.5) * 2.0 * u_shape.x;
  // Down: px below the card's foot (negative where tucked up behind it).
  float below = v_uv.y * (u_shape.y + u_shape.z) - u_shape.y;
  float down = max(below, 0.0) / u_shape.z;

  vec3 color = smooth_swatch(
    vec2(0.5 + across * 0.5, 1.0 - (max(below, 0.0) * 0.7 + u_shape.z * 0.2) / u_shape.w)
  );

  // Two parts. A rim: light held close along the card's bottom edge, as if
  // the edge itself were lit, fading within a few pixels and easing off
  // before the rounded corners. And under it a much fainter, wide, round
  // pool, gone at its own rim rather than merely faint.
  float along = 1.0 - smoothstep(0.6, 0.97, abs(across));
  float rim = exp(-max(below, 0.0) / 6.0) * along;
  float r = length(vec2(across / 1.15, down));
  float pool = exp(-3.2 * r * r) * (1.0 - smoothstep(0.65, 1.0, r));
  float falloff = rim * 0.75 + pool * 0.3;
  // It starts tucked a little way up behind the foot, where the card hides
  // its edge.
  falloff *= smoothstep(-u_shape.y, 0.0, below);

  float a = falloff * u_strength;
  gl_FragColor = vec4(color * a, a);
}
`;

// The blur. A wide blur would be expensive done directly, so the picture is
// halved repeatedly — each step a small smooth filter, each level a quarter of
// the pixels of the last — and the final pass blends, per pixel, the two
// levels either side of the blur it wants. Level k is the picture blurred by
// roughly 2^k pixels. Levels are read with a bicubic filter, which keeps a
// tiny level from showing its pixels when stretched back over the canvas.
const LEVELS = 6;

const PASS_VERTEX = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos;
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

const HALVE_FRAGMENT = `
precision highp float;
uniform sampler2D u_source;
uniform vec2 u_texel;   // one source pixel, in uv
varying vec2 v_uv;
void main() {
  vec4 sum = texture2D(u_source, v_uv) * 4.0;
  sum += texture2D(u_source, v_uv + u_texel);
  sum += texture2D(u_source, v_uv - u_texel);
  sum += texture2D(u_source, v_uv + vec2(u_texel.x, -u_texel.y));
  sum += texture2D(u_source, v_uv - vec2(u_texel.x, -u_texel.y));
  gl_FragColor = sum / 8.0;
}
`;

const levelNumbers = Array.from({ length: LEVELS }, (_, i) => i + 1);

const BLEND_FRAGMENT = `
precision highp float;

uniform sampler2D u_scene;
${levelNumbers.map((k) => `uniform sampler2D u_level${k};\nuniform vec2 u_size${k};`).join("\n")}
uniform vec4 u_zone;    // device px: center x, where the blur starts, where it peaks, peak sigma

varying vec2 v_uv;

// Bicubic (B-spline) lookup from four bilinear taps.
vec4 smooth_tex(sampler2D tex, vec2 size, vec2 uv) {
  vec2 st = uv * size - 0.5;
  vec2 f = fract(st);
  vec2 i = st - f;
  vec2 w0 = f * (f * (-f + 3.0) - 3.0) + 1.0;
  vec2 w1 = f * f * (3.0 * f - 6.0) + 4.0;
  vec2 w2 = f * (f * (-3.0 * f + 3.0) + 3.0) + 1.0;
  vec2 w3 = f * f * f;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (w1 / g0 - 0.5 + i) / size;
  vec2 h1 = (w3 / g1 + 1.5 + i) / size;
  return (
    g0.y * (g0.x * texture2D(tex, vec2(h0.x, h0.y)) + g1.x * texture2D(tex, vec2(h1.x, h0.y))) +
    g1.y * (g0.x * texture2D(tex, vec2(h0.x, h1.y)) + g1.x * texture2D(tex, vec2(h1.x, h1.y)))
  ) / 36.0;
}

vec4 level(float k) {
  if (k < 0.5) return texture2D(u_scene, v_uv);
${levelNumbers
  .slice(0, -1)
  .map((k) => `  if (k < ${k}.5) return smooth_tex(u_level${k}, u_size${k}, v_uv);`)
  .join("\n")}
  return smooth_tex(u_level${LEVELS}, u_size${LEVELS}, v_uv);
}

void main() {
  float reach = abs(gl_FragCoord.x - u_zone.x);
  float t = clamp((reach - u_zone.y) / (u_zone.z - u_zone.y), 0.0, 1.0);
  // Eased in: the blur has no visible starting line.
  float sigma = u_zone.w * t * t;
  vec4 color;
  if (sigma < 0.25) {
    color = texture2D(u_scene, v_uv);
  } else {
    float depth = sigma < 2.0 ? sigma * 0.5 : log2(sigma);
    depth = min(depth, ${LEVELS}.0 - 0.001);
    float k = floor(depth);
    color = mix(level(k), level(k + 1.0), depth - k);
  }

  gl_FragColor = color;
}
`;

type GL = WebGLRenderingContext | WebGL2RenderingContext;

type Surface = {
  fbo: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
};

type Image = {
  texture: WebGLTexture;
  aspect: number;
  /** The miniature the glow is coloured from. */
  swatch: WebGLTexture | null;
};

const isGL2 = (gl: GL): gl is WebGL2RenderingContext =>
  typeof WebGL2RenderingContext !== "undefined" &&
  gl instanceof WebGL2RenderingContext;

export class CarouselRenderer {
  private gl: GL | null = null;
  private program: WebGLProgram | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private images: (Image | null)[] = [];
  private labels: (WebGLTexture | null)[] = [];
  private blank: WebGLTexture | null = null;
  // The glow shares the cards' vertex shader.
  private glowProgram: WebGLProgram | null = null;
  private glowUniforms: Record<string, WebGLUniformLocation | null> = {};
  private anisotropy: { ext: EXT_texture_filter_anisotropic; max: number } | null = null;
  // Kept so the textures can be rebuilt if the browser drops the context
  // (backgrounded tabs on phones do this).
  private sources: ((TexImageSource & { width: number; height: number }) | null)[] = [];
  // The blur pass (WebGL 2 only): the picture is drawn antialiased into
  // `draft`, resolved into `scene`, halved down through `levels`, and blended
  // onto the canvas.
  private halveProgram: WebGLProgram | null = null;
  private halveUniforms: Record<string, WebGLUniformLocation | null> = {};
  private blendProgram: WebGLProgram | null = null;
  private blendUniforms: Record<string, WebGLUniformLocation | null> = {};
  private targets: {
    width: number;
    height: number;
    draft: WebGLFramebuffer;
    samples: WebGLRenderbuffer;
    scene: Surface;
    levels: Surface[];
  } | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private onRestore?: () => void,
  ) {
    canvas.addEventListener("webglcontextlost", this.handleLost);
    canvas.addEventListener("webglcontextrestored", this.handleRestored);
    this.setup();
  }

  get ok() {
    return this.gl !== null && this.program !== null;
  }

  private handleLost = (e: Event) => {
    // Without this the context is never given back.
    e.preventDefault();
    this.program = null;
  };

  private handleRestored = () => {
    this.images = [];
    this.labels = [];
    this.targets = null;
    this.glowProgram = null;
    this.halveProgram = null;
    this.blendProgram = null;
    this.setup();
    this.sources.forEach((source, index) => {
      if (source) this.setImage(index, source);
    });
    this.onRestore?.();
  };

  private setup() {
    const options: WebGLContextAttributes = {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      depth: false,
      stencil: false,
    };
    const gl =
      (this.canvas.getContext("webgl2", options) as WebGL2RenderingContext | null) ??
      (this.canvas.getContext("webgl", options) as WebGLRenderingContext | null);
    if (!gl) return;
    this.gl = gl;

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(shader));
        return null;
      }
      return shader;
    };
    // Every program reads the same unit square from attribute 0.
    const link = (vertexSource: string, fragmentSource: string) => {
      const v = compile(gl.VERTEX_SHADER, vertexSource);
      const f = compile(gl.FRAGMENT_SHADER, fragmentSource);
      const linked = gl.createProgram();
      if (!v || !f || !linked) return null;
      gl.attachShader(linked, v);
      gl.attachShader(linked, f);
      gl.bindAttribLocation(linked, 0, "a_pos");
      gl.linkProgram(linked);
      if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) {
        console.error(gl.getProgramInfoLog(linked));
        return null;
      }
      return linked;
    };

    const program = link(VERTEX, FRAGMENT);
    if (!program) return;
    this.program = program;
    gl.useProgram(program);
    for (const name of [
      "u_card",
      "u_tilt",
      "u_eye",
      "u_view",
      "u_image",
      "u_label",
      "u_crop",
      "u_loaded",
      "u_bright",
      "u_caption",
      "u_ground",
      "u_size",
      "u_corner",
      "u_hairline",
    ]) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.uniform1i(this.uniforms.u_image!, 0);
    gl.uniform1i(this.uniforms.u_label!, 1);
    // neutral-900: what a card is until its image arrives
    gl.uniform3f(this.uniforms.u_ground!, 23 / 255, 23 / 255, 23 / 255);

    const ext = gl.getExtension("EXT_texture_filter_anisotropic");
    this.anisotropy = ext
      ? { ext, max: gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number }
      : null;

    this.blank = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.blank);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([23, 23, 23, 255]),
    );

    const glow = link(VERTEX, GLOW_FRAGMENT);
    if (glow) {
      this.glowProgram = glow;
      for (const name of ["u_card", "u_tilt", "u_eye", "u_view", "u_swatch", "u_shape", "u_strength"]) {
        this.glowUniforms[name] = gl.getUniformLocation(glow, name);
      }
      gl.useProgram(glow);
      gl.uniform1i(this.glowUniforms.u_swatch!, 0);
      gl.useProgram(program);
    }

    if (isGL2(gl)) {
      const halve = link(PASS_VERTEX, HALVE_FRAGMENT);
      const blend = link(PASS_VERTEX, BLEND_FRAGMENT);
      if (halve && blend) {
        this.halveProgram = halve;
        this.halveUniforms = {
          u_source: gl.getUniformLocation(halve, "u_source"),
          u_texel: gl.getUniformLocation(halve, "u_texel"),
        };
        this.blendProgram = blend;
        this.blendUniforms = { u_zone: gl.getUniformLocation(blend, "u_zone") };
        // The scene on unit 0, level k on unit k.
        gl.useProgram(blend);
        gl.uniform1i(gl.getUniformLocation(blend, "u_scene"), 0);
        for (let k = 1; k <= LEVELS; k++) {
          gl.uniform1i(gl.getUniformLocation(blend, `u_level${k}`), k);
          this.blendUniforms[`u_size${k}`] = gl.getUniformLocation(blend, `u_size${k}`);
        }
        gl.useProgram(program);
      }
    }
  }

  setImage(index: number, source: TexImageSource & { width: number; height: number }) {
    const gl = this.gl;
    if (!gl || !this.program) return;
    this.sources[index] = source;
    const previous = this.images[index];
    if (previous) {
      gl.deleteTexture(previous.texture);
      if (previous.swatch) gl.deleteTexture(previous.swatch);
    }
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    // Mipmaps (and anisotropic filtering, where there is any) keep a card
    // clean when it is drawn small and steeply tilted, as the side cards
    // are. WebGL 1 can't mipmap images of arbitrary size.
    if (isGL2(gl)) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (this.anisotropy) {
        gl.texParameterf(
          gl.TEXTURE_2D,
          this.anisotropy.ext.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(8, this.anisotropy.max),
        );
      }
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    this.images[index] = {
      texture,
      aspect: source.width / source.height,
      swatch: this.makeSwatch(gl, source),
    };
  }

  /**
   * The image shrunk to a handful of pixels, cropped the way the card crops it
   * (cover, centered). Shrunk in two steps so that every source pixel
   * contributes: each step is at most a few-to-one average.
   */
  private makeSwatch(gl: GL, source: TexImageSource & { width: number; height: number }) {
    const { width, height } = SWATCH;
    const aspect = width / height;
    const sw = Math.min(source.width, source.height * aspect);
    const sh = sw / aspect;
    const sx = (source.width - sw) / 2;
    const sy = (source.height - sh) / 2;

    const step = document.createElement("canvas");
    step.width = width * 6;
    step.height = height * 6;
    const small = document.createElement("canvas");
    small.width = width;
    small.height = height;
    const stepCtx = step.getContext("2d");
    const smallCtx = small.getContext("2d");
    if (!stepCtx || !smallCtx) return null;
    stepCtx.imageSmoothingQuality = "high";
    smallCtx.imageSmoothingQuality = "high";
    stepCtx.drawImage(source as CanvasImageSource, sx, sy, sw, sh, 0, 0, step.width, step.height);
    smallCtx.drawImage(step, 0, 0, width, height);

    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, small);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  }

  hasImage(index: number) {
    return Boolean(this.images[index]);
  }

  /**
   * A card's caption, drawn (with its scrim) onto a canvas the size of the
   * focused card. Uploaded as-is — no mipmaps, premultiplied — so that on the
   * focused card its pixels land one-to-one and the text stays crisp.
   */
  setLabel(index: number, source: TexImageSource) {
    const gl = this.gl;
    if (!gl || !this.program) return;
    const previous = this.labels[index];
    if (previous) gl.deleteTexture(previous);
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.labels[index] = texture;
  }

  hasLabel(index: number) {
    return Boolean(this.labels[index]);
  }

  private dropTargets(gl: GL) {
    const targets = this.targets;
    if (!targets) return;
    gl.deleteFramebuffer(targets.draft);
    gl.deleteRenderbuffer(targets.samples);
    for (const surface of [targets.scene, ...targets.levels]) {
      gl.deleteFramebuffer(surface.fbo);
      gl.deleteTexture(surface.texture);
    }
    this.targets = null;
  }

  /** The offscreen surfaces for the blur pass, rebuilt when the canvas changes size. */
  private prepareTargets(gl: WebGL2RenderingContext) {
    const width = this.canvas.width;
    const height = this.canvas.height;
    const current = this.targets;
    if (current && current.width === width && current.height === height) {
      return current;
    }
    this.dropTargets(gl);

    const surface = (w: number, h: number): Surface => {
      const texture = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { fbo, texture, width: w, height: h };
    };
    const scene = surface(width, height);
    const levels: Surface[] = [];
    for (let k = 1; k <= LEVELS; k++) {
      levels.push(
        surface(
          Math.max(1, Math.ceil(width / 2 ** k)),
          Math.max(1, Math.ceil(height / 2 ** k)),
        ),
      );
    }

    // Antialiasing has to be asked for explicitly off-canvas.
    const samples = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, samples);
    gl.renderbufferStorageMultisample(
      gl.RENDERBUFFER,
      Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number),
      gl.RGBA8,
      width,
      height,
    );
    const draft = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, draft);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, samples);
    const complete =
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.targets = { width, height, draft, samples, scene, levels };
    if (!complete) {
      // Not worth failing over: the carousel simply draws unblurred.
      this.dropTargets(gl);
      this.blendProgram = null;
      return null;
    }
    return this.targets;
  }

  draw(f: CarouselFrame) {
    const gl = this.gl;
    if (!gl || !this.program) return;
    const u = this.uniforms;

    const w = Math.round(f.width * f.dpr);
    const h = Math.round(f.height * f.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);

    const targets =
      this.blendProgram && f.blur && f.blur.sigma > 0 && isGL2(gl)
        ? this.prepareTargets(gl)
        : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets ? targets.draft : null);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Glows first: every card lies over every glow.
    if (f.glow && this.glowProgram) {
      const g = this.glowUniforms;
      const wide = 1.6;
      const tuck = 10;
      gl.useProgram(this.glowProgram);
      gl.uniform2f(g.u_view!, f.width, f.height);
      gl.uniform3f(g.u_eye!, f.eyeX, f.eyeY, f.perspective);
      gl.activeTexture(gl.TEXTURE0);
      for (const card of f.cards) {
        const image = this.images[card.index];
        const strength = f.glow.strength * card.glow * card.loaded;
        if (!image?.swatch || strength <= 0.002) continue;
        gl.bindTexture(gl.TEXTURE_2D, image.swatch);
        // Hung from the card's foot, starting `tuck` px up behind it.
        const height = tuck + f.glow.reach;
        gl.uniform4f(
          g.u_card!,
          card.x,
          card.y + card.height / 2 - tuck + height / 2,
          card.width * wide,
          height,
        );
        gl.uniform2f(g.u_tilt!, Math.cos(card.tilt), Math.sin(card.tilt));
        gl.uniform4f(g.u_shape!, wide, tuck, f.glow.reach, card.height);
        gl.uniform1f(g.u_strength!, strength);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      gl.useProgram(this.program);
    }

    gl.uniform2f(u.u_view!, f.width, f.height);
    gl.uniform3f(u.u_eye!, f.eyeX, f.eyeY, f.perspective);

    for (const card of f.cards) {
      if (card.absent) continue;
      const image = this.images[card.index];
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, image ? image.texture : this.blank);
      // object-fit: cover, centered.
      const fit = image ? card.width / card.height / image.aspect : 1;
      const sx = Math.min(1, fit);
      const sy = Math.min(1, 1 / fit);
      gl.uniform4f(u.u_crop!, sx, sy, (1 - sx) / 2, (1 - sy) / 2);
      gl.uniform1f(u.u_loaded!, image ? card.loaded : 0);

      const label = this.labels[card.index];
      const caption = label ? card.caption : 0;
      if (caption > 0) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, label!);
      }
      gl.uniform1f(u.u_caption!, caption);
      gl.uniform1f(u.u_hairline!, f.hairline * card.caption);

      gl.uniform4f(u.u_card!, card.x, card.y, card.width, card.height);
      gl.uniform2f(u.u_tilt!, Math.cos(card.tilt), Math.sin(card.tilt));
      gl.uniform1f(u.u_bright!, card.brightness);
      gl.uniform2f(u.u_size!, card.width, card.height);
      gl.uniform2f(u.u_corner!, f.corner, 1 / f.dpr);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    if (targets && isGL2(gl)) this.develop(gl, targets, f);
  }

  /** Take the drafted picture down through the levels and blend it onto the canvas. */
  private develop(
    gl: WebGL2RenderingContext,
    targets: NonNullable<CarouselRenderer["targets"]>,
    f: CarouselFrame,
  ) {
    const { blur, dpr } = f;
    const { width, height, scene, levels } = targets;

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets.draft);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.fbo);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);

    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);

    gl.useProgram(this.halveProgram);
    gl.uniform1i(this.halveUniforms.u_source!, 0);
    let source = scene;
    for (const target of levels) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.width, target.height);
      gl.bindTexture(gl.TEXTURE_2D, source.texture);
      gl.uniform2f(this.halveUniforms.u_texel!, 1 / source.width, 1 / source.height);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      source = target;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.blendProgram);
    gl.bindTexture(gl.TEXTURE_2D, scene.texture);
    levels.forEach((surface, i) => {
      gl.activeTexture(gl.TEXTURE1 + i);
      gl.bindTexture(gl.TEXTURE_2D, surface.texture);
      gl.uniform2f(this.blendUniforms[`u_size${i + 1}`]!, surface.width, surface.height);
    });
    const u = this.blendUniforms;
    if (blur) {
      gl.uniform4f(u.u_zone!, blur.center * dpr, blur.from * dpr, blur.to * dpr, blur.sigma * dpr);
    } else {
      gl.uniform4f(u.u_zone!, 0, 0, 1, 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.enable(gl.BLEND);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
  }

  destroy() {
    this.canvas.removeEventListener("webglcontextlost", this.handleLost);
    this.canvas.removeEventListener("webglcontextrestored", this.handleRestored);
    const gl = this.gl;
    if (gl) {
      for (const image of this.images) {
        if (!image) continue;
        gl.deleteTexture(image.texture);
        if (image.swatch) gl.deleteTexture(image.swatch);
      }
      for (const label of this.labels) if (label) gl.deleteTexture(label);
      if (this.blank) gl.deleteTexture(this.blank);
      if (this.program) gl.deleteProgram(this.program);
      if (this.glowProgram) gl.deleteProgram(this.glowProgram);
      if (this.halveProgram) gl.deleteProgram(this.halveProgram);
      if (this.blendProgram) gl.deleteProgram(this.blendProgram);
      this.dropTargets(gl);
    }
    this.gl = null;
    this.program = null;
    this.halveProgram = null;
    this.blendProgram = null;
  }
}
