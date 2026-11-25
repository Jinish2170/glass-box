// GLSL for the hologram. Restraint is the point: a real projected display has a fine scan texture, a little colour
// fringing toward its edges and a soft emitter below it, not neon. Everything fades with distance from the middle of
// the stage (world y = 0), so a page reads as a band of light.

export const screenVertex = /* glsl */ `
uniform float uCurve;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec3 p = position;
  p.z += p.x * p.x * uCurve; // the edges lean toward the viewer: a concave projection surface
  vec4 w = modelMatrix * vec4(p, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const screenFragment = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uTint;
uniform vec3 uTint2;
uniform float uTime;
uniform float uBand;
uniform float uOpacity;
uniform float uSweep;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  float edgeDist = min(vUv.x, 1.0 - vUv.x);
  float fringe = (1.0 - smoothstep(0.0, 0.08, edgeDist)) * 0.0022;
  vec3 c = vec3(texture2D(uMap, vUv + vec2(fringe, 0.0)).r, texture2D(uMap, vUv).g, texture2D(uMap, vUv - vec2(fringe, 0.0)).b);
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  vec3 col = mix(c, uTint * (0.35 + lum), 0.16);
  col = mix(vec3(lum), col, 1.1); // a touch more colour, so the page glows instead of greying
  col *= 0.97 + 0.03 * sin(vWorld.y * 520.0);
  col *= 0.993 + 0.007 * sin(uTime * 23.0);
  float edge = 1.0 - smoothstep(0.0, 0.012, edgeDist);
  float dist = vWorld.y < 0.0 ? -vWorld.y * 1.3 : vWorld.y; // SOLID and BELOW_SCALE in holo.ts
  float fade = 1.0 - smoothstep(uBand * 0.75, uBand, dist);
  float sweep = smoothstep(0.18, 0.0, abs(vWorld.y - uSweep));
  // A rim light that runs from the tint at the top of the stage to its partner at the bottom.
  vec3 rim = mix(uTint2, uTint, smoothstep(-uBand, uBand, vWorld.y));
  col += rim * (edge * 0.6 + sweep * 0.14 + 0.05 * vUv.x);
  gl_FragColor = vec4(col, (0.92 * uOpacity + edge * 0.08) * fade);
  #include <colorspace_fragment>
}`;

export const lineVertex = /* glsl */ `
attribute vec3 color;
uniform float uCurve;
varying vec3 vColor;
varying float vY;
void main() {
  vColor = color;
  vec3 p = position;
  p.z += p.x * p.x * uCurve;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vY = w.y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const lineFragment = /* glsl */ `
uniform float uBand;
uniform float uOpacity;
varying vec3 vColor;
varying float vY;
void main() {
  float dist = vY < 0.0 ? -vY * 1.3 : vY;
  float fade = 1.0 - smoothstep(uBand * 0.75, uBand, dist);
  gl_FragColor = vec4(vColor, uOpacity * fade);
  #include <colorspace_fragment>
}`;

export const flatVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// The emitter: two hairline rings, a soft pool of light, and the scan's six stages as arcs (0 waiting, 0.5 working,
// 1 done, -1 skipped). A finished scan shows a closed ring.
export const emitterFragment = /* glsl */ `
uniform vec3 uTint;
uniform vec3 uTint2;
uniform float uTime;
uniform float uStages[6];
varying vec2 vUv;
float stageAt(float i) {
  if (i < 0.5) return uStages[0];
  if (i < 1.5) return uStages[1];
  if (i < 2.5) return uStages[2];
  if (i < 3.5) return uStages[3];
  if (i < 4.5) return uStages[4];
  return uStages[5];
}
void main() {
  vec2 q = vUv - 0.5;
  float r = length(q) * 2.0;
  float rings = smoothstep(0.006, 0.0, abs(r - 0.975)) * 0.5 + smoothstep(0.004, 0.0, abs(r - 0.70)) * 0.22;
  float pool = pow(max(0.0, 1.0 - r), 3.0) * 0.3 + pow(max(0.0, 1.0 - r), 1.5) * 0.07;
  float t = fract((atan(q.y, q.x) + 3.14159265) / 6.2831853 + 0.25);
  float seg = floor(t * 6.0);
  float within = fract(t * 6.0);
  float arc = smoothstep(0.01, 0.0, abs(r - 0.85)) * smoothstep(0.0, 0.04, within) * smoothstep(1.0, 0.96, within);
  float s = stageAt(seg);
  float level = s < -0.5 ? 0.06 : s < 0.25 ? 0.14 : s < 0.75 ? 0.5 + 0.4 * sin(uTime * 3.2) : 0.85;
  float a = clamp(rings + pool + arc * level, 0.0, 1.0) * (1.0 - smoothstep(0.975, 1.0, r));
  gl_FragColor = vec4(mix(uTint, uTint2, smoothstep(0.2, 1.0, r)), a);
  #include <colorspace_fragment>
}`;

// A short lip of light rising off the emitter, fading upward.
export const lipFragment = /* glsl */ `
uniform vec3 uTint;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(uTint, pow(1.0 - vUv.y, 2.2) * 0.1);
  #include <colorspace_fragment>
}`;

// A sheet of glass in the exploded layers: a gradient fill that is denser toward its foot, a bright rim and a slow
// band of light travelling up it. Drawn additively, so overlapping sheets add up like light, not paint.
export const plateFragment = /* glsl */ `
uniform vec3 uA;
uniform vec3 uB;
uniform float uTime;
varying vec2 vUv;
void main() {
  vec3 col = mix(uB, uA, vUv.y);
  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float rim = smoothstep(0.05, 0.0, edge);
  float haze = 0.018 + 0.05 * pow(1.0 - vUv.y, 2.0);
  float band = smoothstep(0.1, 0.0, abs(fract(uTime * 0.06) - vUv.y)) * 0.06;
  gl_FragColor = vec4(col, haze + rim * 0.26 + band);
  #include <colorspace_fragment>
}`;
