// GLSL for the hologram look. Everything fades with distance from the middle of the stage (world y = 0), so a page
// reads as a band of light, not a poster.

export const screenVertex = /* glsl */ `
uniform float uCurve;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec3 p = position;
  p.z += p.x * p.x * uCurve; // the edges lean toward the viewer: a concave projection screen
  vec4 w = modelMatrix * vec4(p, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const screenFragment = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uTint;
uniform float uTime;
uniform float uBand;
uniform float uOpacity;
uniform float uSweep;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vec3 c = texture2D(uMap, vUv).rgb;
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  vec3 holo = mix(c, uTint * (0.30 + lum * 1.15), 0.40);
  float scan = 0.91 + 0.09 * sin(vWorld.y * 240.0 - uTime * 3.0);
  float flick = 0.97 + 0.03 * sin(uTime * 41.0 + vWorld.y * 5.0);
  float edge = 1.0 - smoothstep(0.0, 0.03, min(vUv.x, 1.0 - vUv.x));
  float fade = 1.0 - smoothstep(uBand * 0.45, uBand, abs(vWorld.y));
  float sweep = smoothstep(0.12, 0.0, abs(vWorld.y - uSweep));
  vec3 col = holo * scan * flick + uTint * (edge * 0.9 + sweep * 0.6);
  float a = (0.82 * uOpacity + edge * 0.25 + sweep * 0.3) * fade;
  gl_FragColor = vec4(col, a);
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
  float fade = 1.0 - smoothstep(uBand * 0.45, uBand, abs(vY));
  gl_FragColor = vec4(vColor, uOpacity * fade);
  #include <colorspace_fragment>
}`;

export const flatVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const baseFragment = /* glsl */ `
uniform vec3 uTint;
uniform float uTime;
varying vec2 vUv;
void main() {
  vec2 q = vUv - 0.5;
  float r = length(q) * 2.0;
  float ang = atan(q.y, q.x);
  float ring1 = smoothstep(0.014, 0.0, abs(r - 0.985));
  float ring2 = smoothstep(0.009, 0.0, abs(r - 0.80)) * 0.6;
  float ring3 = smoothstep(0.009, 0.0, abs(r - 0.55)) * 0.45;
  float ticks = smoothstep(0.55, 0.0, abs(sin(ang * 48.0 + uTime * 0.25))) * smoothstep(0.90, 0.92, r) * smoothstep(0.985, 0.95, r) * 0.7;
  float glow = pow(max(0.0, 1.0 - r), 2.4) * 0.38;
  float sweepAng = mod(ang - uTime * 0.9, 6.2832);
  float sweep = smoothstep(1.3, 0.0, sweepAng) * smoothstep(1.0, 0.25, r) * 0.38;
  float a = clamp(ring1 + ring2 + ring3 + ticks + glow + sweep, 0.0, 1.0) * (1.0 - smoothstep(0.985, 1.0, r));
  gl_FragColor = vec4(uTint, a);
  #include <colorspace_fragment>
}`;

export const beamFragment = /* glsl */ `
uniform vec3 uTint;
uniform float uTime;
varying vec2 vUv;
void main() {
  float h = vUv.y;
  float a = pow(1.0 - h, 1.9) * 0.17;
  a *= 0.82 + 0.18 * sin(vUv.x * 80.0 + uTime * 1.5);
  gl_FragColor = vec4(uTint * 1.1, a);
  #include <colorspace_fragment>
}`;

export const particleVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uHeight;
varying float vA;
void main() {
  vec3 p = position;
  float t = fract(aSeed + uTime * 0.035 * (0.5 + aSeed));
  p.y = t * uHeight - uHeight * 0.5;
  p.x += sin(uTime * 0.4 + aSeed * 40.0) * 0.06;
  vA = sin(t * 3.14159) * (0.35 + 0.65 * aSeed);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = (1.0 + aSeed * 2.0) * (20.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

export const particleFragment = /* glsl */ `
uniform vec3 uTint;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d) * vA;
  gl_FragColor = vec4(uTint, a);
  #include <colorspace_fragment>
}`;
