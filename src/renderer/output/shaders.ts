// 出力用シェーダー
// 1. シーン：2枚の素材（A＝今、B＝次）をトランジションで合成（R5）。テストパターンもここで描く
// 2. エフェクト：シーンにエフェクトをかける（R4）。前のフレームを残像に使う
// 3. 仕上げ：台形補正・切り詰め（R17）、待機表示（R13）、明るさ・ブラックアウト（R7）

export const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`

/** トランジションの番号（シェーダーの uMode と対応） */
export const TRANSITION_MODE = {
  cut: 0,
  crossfade: 1,
  wipe: 2,
  zoom: 3,
  noise: 4,
  glitch: 5,
  slide: 6
} as const

const COMMON = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform vec2 uResolution;
uniform float uTime;
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
`

export const SCENE_SHADER = `${COMMON}
uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform vec2 uScaleA;
uniform vec2 uScaleB;
uniform bool uHasA;
uniform bool uHasB;
uniform float uProgress;
uniform int uMode;
uniform vec2 uDir;
uniform bool uTestPattern;

vec4 sampleFit(sampler2D tex, vec2 uv, vec2 scale, bool has) {
  if (!has) return vec4(0.0, 0.0, 0.0, 1.0);
  vec2 u = (uv - 0.5) / scale + 0.5;
  if (u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) return vec4(0.0, 0.0, 0.0, 1.0);
  // 透明な部分は黒の上に重ねる（透明な PNG の透明部分が白く出ないように）
  vec4 c = texture(tex, vec2(u.x, 1.0 - u.y));
  return vec4(c.rgb * c.a, 1.0);
}

vec4 testPattern(vec2 uv) {
  vec2 px = uv * uResolution;
  int bar = int(floor(uv.x * 8.0));
  vec3 bars[8] = vec3[8](vec3(1), vec3(1,1,0), vec3(0,1,1), vec3(0,1,0), vec3(1,0,1), vec3(1,0,0), vec3(0,0,1), vec3(0));
  vec3 col = uv.y > 0.8 ? bars[bar] : vec3(0.08);
  vec2 grid = abs(fract(uv * 16.0) - 0.5);
  vec2 lineW = 1.5 * 16.0 / uResolution;
  if (grid.x > 0.5 - lineW.x || grid.y > 0.5 - lineW.y) col = vec3(0.8);
  float aspect = uResolution.x / uResolution.y;
  float d = length((uv - 0.5) * vec2(aspect, 1.0));
  if (abs(d - 0.35) < 2.0 / uResolution.y) col = vec3(1.0);
  if (px.x < 4.0 || px.y < 4.0 || px.x > uResolution.x - 4.0 || px.y > uResolution.y - 4.0) col = vec3(1.0, 0.2, 0.2);
  return vec4(col, 1.0);
}

void main() {
  vec2 uv = vUv;
  if (uTestPattern) { outColor = testPattern(uv); return; }
  float p = clamp(uProgress, 0.0, 1.0);
  vec4 color;
  if (uMode == 0) {
    color = p >= 1.0 ? sampleFit(uTexB, uv, uScaleB, uHasB) : sampleFit(uTexA, uv, uScaleA, uHasA);
  } else if (uMode == 1) {
    color = mix(sampleFit(uTexA, uv, uScaleA, uHasA), sampleFit(uTexB, uv, uScaleB, uHasB), smoothstep(0.0, 1.0, p));
  } else if (uMode == 2) {
    float d = dot(uv - 0.5, uDir) + 0.5;
    float edge = smoothstep(p - 0.02, p + 0.02, d);
    color = mix(sampleFit(uTexB, uv, uScaleB, uHasB), sampleFit(uTexA, uv, uScaleA, uHasA), edge);
  } else if (uMode == 3) {
    float z = 1.0 + p * 1.5;
    vec4 a = sampleFit(uTexA, (uv - 0.5) / z + 0.5, uScaleA, uHasA);
    vec4 b = sampleFit(uTexB, (uv - 0.5) * (1.0 + (1.0 - p) * 0.3) + 0.5, uScaleB, uHasB);
    color = mix(a, b, smoothstep(0.2, 1.0, p));
  } else if (uMode == 4) {
    float n = hash(floor(uv * uResolution / 6.0));
    color = n < p ? sampleFit(uTexB, uv, uScaleB, uHasB) : sampleFit(uTexA, uv, uScaleA, uHasA);
  } else if (uMode == 5) {
    float amount = sin(p * 3.14159);
    float row = floor(uv.y * 24.0);
    float shift = (hash(vec2(row, floor(uTime * 24.0))) - 0.5) * 0.25 * amount;
    vec2 g = vec2(uv.x + shift, uv.y);
    bool useB = hash(vec2(row, 7.0)) < p;
    vec4 base = useB ? sampleFit(uTexB, g, uScaleB, uHasB) : sampleFit(uTexA, g, uScaleA, uHasA);
    float split = 0.01 * amount;
    vec4 r = useB ? sampleFit(uTexB, g + vec2(split, 0.0), uScaleB, uHasB) : sampleFit(uTexA, g + vec2(split, 0.0), uScaleA, uHasA);
    color = vec4(r.r, base.g, base.b, 1.0);
  } else {
    float e = smoothstep(0.0, 1.0, p);
    vec4 a = sampleFit(uTexA, uv + uDir * e, uScaleA, uHasA);
    vec4 b = sampleFit(uTexB, uv - uDir * (1.0 - e), uScaleB, uHasB);
    float d = dot(uv - 0.5, uDir) + 0.5;
    color = d > 1.0 - e ? b : a;
  }
  outColor = vec4(color.rgb, 1.0);
}`

/** エフェクト：uFx の順番は EFFECT_IDS と同じ（rgb, glitch, invert, hue, mosaic, kaleido, zoom, blur, feedback, strobe, infzoom, shake, rotate, tile, poster, neon, glow） */
export const EFFECT_SHADER = `${COMMON}
uniform sampler2D uScene;
uniform sampler2D uPrev;
uniform float uFx[17];

vec3 hueRotate(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  float ca = cos(a);
  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}

// 画面の外を指したら鏡のように折り返す（揺れ・回転で端が伸びないように）
vec2 mirror(vec2 u) {
  return 1.0 - abs(1.0 - mod(u, 2.0));
}

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / uResolution.y;

  // 形を変える効果（座標をずらす）
  // 無限ズーム：画面の中に丸く切り抜いた半分の大きさの同じ画面が入れ子になり、その奥へズームし続ける（1秒で1段）
  if (uFx[10] > 0.0) {
    const float LEVEL = 2.0;
    vec2 c = (uv - 0.5) / pow(LEVEL, fract(uTime));
    // 中心からの距離を縦横比を直した円で測る。いちばん外の円は画面の高さいっぱい（四隅はそのまま見せる）
    float m = max(length(c * vec2(aspect, 1.0)) * 2.0, 1e-4);
    float n = clamp(floor(-log2(m)), 0.0, 12.0);
    vec2 z = c * pow(LEVEL, n) + 0.5;
    uv = mix(uv, z, uFx[10]);
  }
  // 揺れ：1秒に12回、上下左右にずらす
  if (uFx[11] > 0.0) {
    float t = floor(uTime * 12.0);
    uv += (vec2(hash(vec2(t, 1.0)), hash(vec2(t, 2.0))) - 0.5) * 0.08 * uFx[11];
  }
  // 回転：縦横比を保ったまま中心で回す
  if (uFx[12] > 0.0) {
    float a = uTime * 0.6;
    vec2 c = (uv - 0.5) * vec2(aspect, 1.0);
    c = mat2(cos(a), sin(a), -sin(a), cos(a)) * c;
    uv = mix(uv, c / vec2(aspect, 1.0) + 0.5, uFx[12]);
  }
  // タイル分割：弱いときは 2×2、強いときは 3×3
  if (uFx[13] > 0.05) uv = fract(uv * (uFx[13] > 0.6 ? 3.0 : 2.0));
  uv = mirror(uv);
  if (uFx[5] > 0.0) {
    vec2 c = (uv - 0.5) * vec2(aspect, 1.0);
    float r = length(c);
    float a = atan(c.y, c.x) + uTime * 0.3;
    float seg = 6.2831853 / 6.0;
    a = mod(a, seg);
    a = abs(a - seg * 0.5);
    vec2 k = vec2(cos(a), sin(a)) * r / vec2(aspect, 1.0) + 0.5;
    uv = mix(uv, k, uFx[5]);
  }
  if (uFx[6] > 0.0) uv = (uv - 0.5) / (1.0 + 0.25 * uFx[6]) + 0.5;
  if (uFx[4] > 0.0) {
    float cells = mix(240.0, 24.0, uFx[4]);
    vec2 size = vec2(cells * aspect, cells);
    uv = (floor(uv * size) + 0.5) / size;
  }
  if (uFx[1] > 0.0) {
    float row = floor(uv.y * 32.0);
    float t = floor(uTime * 20.0);
    if (hash(vec2(row, t)) < 0.35 * uFx[1]) uv.x += (hash(vec2(t, row)) - 0.5) * 0.3 * uFx[1];
  }

  // 色を取り出す（RGBずらし・ぼかし）
  vec3 col;
  float split = 0.02 * uFx[0];
  if (uFx[7] > 0.0) {
    vec2 px = 1.0 / uResolution * (1.0 + 10.0 * uFx[7]);
    col = vec3(0.0);
    for (int x = -2; x <= 2; x++)
      for (int y = -2; y <= 2; y++)
        col += texture(uScene, uv + vec2(float(x), float(y)) * px).rgb;
    col /= 25.0;
  } else {
    col = texture(uScene, uv).rgb;
  }
  if (split > 0.0) {
    col.r = texture(uScene, uv + vec2(split, 0.0)).r;
    col.b = texture(uScene, uv - vec2(split, 0.0)).b;
  }

  // 光の効果（輪郭ネオン・グロー）。周りの色を見るので、座標を決めたあとで行う
  if (uFx[15] > 0.0) {
    vec2 px = 1.5 / uResolution;
    float gx = luma(texture(uScene, uv + vec2(px.x, 0.0)).rgb) - luma(texture(uScene, uv - vec2(px.x, 0.0)).rgb);
    float gy = luma(texture(uScene, uv + vec2(0.0, px.y)).rgb) - luma(texture(uScene, uv - vec2(0.0, px.y)).rgb);
    float edge = clamp(length(vec2(gx, gy)) * 6.0, 0.0, 1.0);
    vec3 neon = hueRotate(vec3(1.0, 0.15, 0.8), uTime * 0.8 + uv.y * 2.0);
    // 元の映像を薄く残して、急に真っ暗にならないようにする
    col = mix(col, col * 0.3 + neon * edge * 1.6, uFx[15]);
  }
  if (uFx[16] > 0.0) {
    vec3 bloom = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 0.5236;
      vec2 o = vec2(cos(a), sin(a)) * (0.012 + 0.012 * float(i % 3)) / vec2(aspect, 1.0);
      bloom += max(texture(uScene, uv + o).rgb - 0.55, 0.0);
    }
    col += bloom / 12.0 * 2.5 * uFx[16];
  }

  // 色の効果
  if (uFx[14] > 0.0) {
    float levels = mix(12.0, 3.0, uFx[14]);
    col = floor(col * levels + 0.5) / levels;
  }
  if (uFx[3] > 0.0) col = hueRotate(col, uTime * 1.5 * uFx[3] + uFx[3] * 2.0);
  if (uFx[2] > 0.5) col = 1.0 - col;
  if (uFx[8] > 0.0) col = max(col, texture(uPrev, vUv).rgb * 0.85 * uFx[8]);
  col = mix(col, vec3(1.0), clamp(uFx[9], 0.0, 1.0));

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`

export const FINAL_SHADER = `${COMMON}
uniform sampler2D uImage;
uniform mat3 uScreenToSource;
uniform vec4 uCrop;          // top, right, bottom, left
uniform float uBrightness;
uniform float uStandby;      // 0〜1
uniform bool uHasStandby;
uniform sampler2D uStandbyTex;
uniform vec2 uStandbyScale;
// ロゴ・文字の重ね表示（R22）。範囲は素材の座標（左上が原点）で 左・上・右・下
uniform sampler2D uOverlayTex;
uniform bool uHasOverlay;
uniform vec4 uOverlayRect;
uniform float uOverlayAlpha;

void main() {
  // 画面の座標（左上が原点）から、素材の座標に戻す
  vec2 screen = vec2(vUv.x, 1.0 - vUv.y);
  vec3 q = uScreenToSource * vec3(screen, 1.0);
  vec2 src = q.xy / q.z;
  bool inside = src.x >= uCrop.w && src.x <= 1.0 - uCrop.y && src.y >= uCrop.x && src.y <= 1.0 - uCrop.z;
  vec3 col = vec3(0.0);
  if (inside) {
    vec2 uv = vec2(src.x, 1.0 - src.y);
    col = texture(uImage, uv).rgb;
    if (uStandby > 0.0) {
      vec3 standby = vec3(0.0);
      if (uHasStandby) {
        vec2 u = (uv - 0.5) / uStandbyScale + 0.5;
        if (u.x >= 0.0 && u.x <= 1.0 && u.y >= 0.0 && u.y <= 1.0) {
          // 透明な部分は黒にする（ロゴなど透明な PNG が白く出ないように、R13）
          vec4 sb = texture(uStandbyTex, vec2(u.x, 1.0 - u.y));
          standby = sb.rgb * sb.a;
        }
      }
      col = mix(col, standby, uStandby);
    }
    // ロゴ・文字はエフェクトをかけずに一番上に重ねる。台形補正には一緒に従い、ブラックアウトでは一緒に消える
    if (uHasOverlay && uOverlayAlpha > 0.0 && src.x >= uOverlayRect.x && src.x <= uOverlayRect.z && src.y >= uOverlayRect.y && src.y <= uOverlayRect.w) {
      vec2 t = (src - uOverlayRect.xy) / (uOverlayRect.zw - uOverlayRect.xy);
      vec4 ov = texture(uOverlayTex, t);
      col = mix(col, ov.rgb, ov.a * uOverlayAlpha);
    }
  }
  outColor = vec4(col * uBrightness, 1.0);
}`
