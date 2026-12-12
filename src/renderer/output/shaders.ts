// 出力用シェーダー：2枚の素材（A＝今の素材、B＝次の素材）をトランジションで合成する（R5）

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

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform vec2 uScaleA;      // 素材Aの拡大率（cover/contain の合わせ込み）
uniform vec2 uScaleB;
uniform bool uHasA;
uniform bool uHasB;
uniform float uProgress;   // 0→1
uniform int uMode;
uniform vec2 uDir;         // ワイプ・スライドの方向
uniform float uTime;
uniform vec2 uResolution;
uniform float uBrightness; // 0〜1（ブラックアウトは 0）
uniform bool uTestPattern;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

vec4 sampleFit(sampler2D tex, vec2 uv, vec2 scale, bool has) {
  if (!has) return vec4(0.0, 0.0, 0.0, 1.0);
  vec2 u = (uv - 0.5) / scale + 0.5;
  if (u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) return vec4(0.0, 0.0, 0.0, 1.0);
  return texture(tex, vec2(u.x, 1.0 - u.y));
}

vec4 testPattern(vec2 uv) {
  vec2 px = uv * uResolution;
  // 8色のカラーバー
  int bar = int(floor(uv.x * 8.0));
  vec3 bars[8] = vec3[8](vec3(1), vec3(1,1,0), vec3(0,1,1), vec3(0,1,0), vec3(1,0,1), vec3(1,0,0), vec3(0,0,1), vec3(0));
  vec3 col = uv.y > 0.8 ? bars[bar] : vec3(0.08);
  // 格子（16分割）
  vec2 grid = abs(fract(uv * 16.0) - 0.5);
  vec2 lineW = 1.5 * 16.0 / uResolution;
  if (grid.x > 0.5 - lineW.x || grid.y > 0.5 - lineW.y) col = vec3(0.8);
  // 中央の円と外枠
  float aspect = uResolution.x / uResolution.y;
  float d = length((uv - 0.5) * vec2(aspect, 1.0));
  if (abs(d - 0.35) < 2.0 / uResolution.y) col = vec3(1.0);
  if (px.x < 3.0 || px.y < 3.0 || px.x > uResolution.x - 3.0 || px.y > uResolution.y - 3.0) col = vec3(1.0, 0.2, 0.2);
  return vec4(col, 1.0);
}

void main() {
  vec2 uv = vUv;
  if (uTestPattern) {
    outColor = testPattern(uv);
    return;
  }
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

  outColor = vec4(color.rgb * uBrightness, 1.0);
}`
