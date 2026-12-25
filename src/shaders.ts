/** All shader code. Plate files put north on z, three.js puts it on y; `flip` turns one into the other. */
const head = /* glsl */ `
precision highp float; precision highp int; precision highp sampler2D;
const float PI = 3.14159265;`

/** Turns a present-day position to where its plate was at time t (million years ago). */
const turn = /* glsl */ `
uniform sampler2D rot; uniform float step_;
vec3 turn(vec3 v, float t, int plate) {
  float s = t / step_; int last = textureSize(rot, 0).x - 1; int i = clamp(int(floor(s)), 0, last - 1);
  vec4 q = normalize(mix(texelFetch(rot, ivec2(i, plate), 0), texelFetch(rot, ivec2(i + 1, plate), 0), s - float(i)));
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
vec3 flip(vec3 r) { return vec3(r.x, r.z, -r.y); }`

/** Reads a relief map, and blends two so that land which has moved on does not leave a ghost behind. */
const relief = /* glsl */ `
uniform sampler2D mapA, mapB; uniform float blend;
vec3 look(sampler2D map, vec3 v) {
  v = normalize(v); vec2 uv = vec2(atan(v.y, v.x) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(v.z, -1.0, 1.0)) / PI); float u2 = fract(uv.x + 0.5);
  vec2 dx = dFdx(uv), dy = dFdy(uv); float ex = dFdx(u2), ey = dFdy(u2); // u2 has no jump at 180 degrees
  if (abs(ex) < abs(dx.x)) dx.x = ex; if (abs(ey) < abs(dy.x)) dy.x = ey;
  return textureGrad(map, uv, dx, dy).rgb;
}
vec3 settle(vec3 a, vec3 b) {
  float d = min(a.r, 0.56) - min(b.r, 0.56); // red rises from deep sea to shallow sea to land
  float late = smoothstep(0.72, 1.0, blend), early = smoothstep(0.0, 0.28, blend);
  float k = d > 0.0 ? early : late;
  return mix(a, b, mix(blend, k, smoothstep(0.03, 0.12, abs(d))));
}
/** The relief maps are drawn with one set of sea colours, from deep to shallow. This swaps in the chosen set and leaves land and ice alone. */
uniform vec3 deep, mid, shallow;
vec3 dress(vec3 c) {
  vec3 water = c.g < 0.51 ? mix(deep, mid, clamp((c.g - 0.3) / 0.21, 0.0, 1.0)) : mix(mid, shallow, clamp((c.g - 0.51) / 0.28, 0.0, 1.0));
  return mix(c, water * min(1.0, 0.4 + 2.0 * c.g), smoothstep(0.09, 0.19, c.b - c.r)); // only the sea is this much bluer than red
}
uniform float rim; // how bright the edge of the globe is
float shade(float facing) { return mix(rim, 1.0, smoothstep(0.0, 0.5, facing)); }`

export const pieceVertex = /* glsl */ `${head}${turn}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition; uniform float time_, timeA, timeB;
in vec3 position; in float plate, born, kind; out vec3 vA, vB; out float vFacing, vKind;
void main() {
  if (time_ > born + 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 v = normalize(position), p = flip(turn(v, time_, int(plate)));
  vA = turn(v, timeA, int(plate)); vB = turn(v, timeB, int(plate)); vKind = kind;
  vFacing = dot(p, normalize(cameraPosition - p)); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`
export const pieceFragment = /* glsl */ `${head}${relief}
in vec3 vA, vB; in float vFacing, vKind; out vec4 color;
void main() { vec3 a = look(mapA, vA), b = look(mapB, vB); bool piece = vKind > 254.5; color = vec4(dress(piece ? mix(a, b, blend) : settle(a, b)) * shade(vFacing), piece ? 1.0 : smoothstep(0.0, 200.0, vKind)); }`

export const plainVertex = /* glsl */ `${head}${turn}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition; uniform float time_; uniform vec3 land[8]; uniform vec3 shelf[8];
in vec3 position; in float plate, born, group_, kind; out vec3 vColor; out float vFacing;
void main() {
  if (time_ > born + 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 p = flip(turn(normalize(position), time_, int(plate)));
  vColor = kind > 0.5 ? land[int(group_)] : shelf[int(group_)];
  vFacing = dot(p, normalize(cameraPosition - p)); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`
export const plainFragment = /* glsl */ `${head}
uniform float rim; in vec3 vColor; in float vFacing; out vec4 color;
void main() { color = vec4(vColor * mix(rim, 1.0, smoothstep(0.0, 0.5, vFacing)), 1.0); }`

/** Today's coast: every segment is a thin rectangle, so its width is in screen pixels. */
export const lineVertex = /* glsl */ `${head}${turn}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition, faint, strong; uniform float time_, thin, thick, opacity; uniform vec2 screen; uniform int marked;
in vec2 position; in vec3 a, b; in float plate, born; out vec4 vColor;
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (time_ > born + 0.5) return;
  vec3 p = flip(turn(normalize(a), time_, int(plate))), q = flip(turn(normalize(b), time_, int(plate)));
  if (dot(p, cameraPosition) < 1.01 || dot(q, cameraPosition) < 1.01) return; // over the horizon
  bool mark = int(plate) == marked; mat4 m = projectionMatrix * modelViewMatrix;
  vec4 cp = m * vec4(p, 1.0), cq = m * vec4(q, 1.0); vec2 along = (cq.xy / cq.w - cp.xy / cp.w) * screen;
  if (length(along) < 1e-4) along = vec2(1.0, 0.0); along = normalize(along);
  vec4 c = mix(cp, cq, position.x); float w = mark ? thick : thin;
  c.xy += (vec2(-along.y, along.x) * position.y + along * (position.x * 2.0 - 1.0) * 0.5) * w / screen * c.w;
  gl_Position = c; vColor = mark ? vec4(strong, 1.0) : vec4(faint, opacity);
}`
export const lineFragment = /* glsl */ `${head}
in vec4 vColor; out vec4 color; void main() { color = vColor; }`

export const seaVertex = /* glsl */ `${head}
uniform mat4 projectionMatrix, modelViewMatrix; in vec3 position; out vec3 vPos;
void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
export const seaFragment = /* glsl */ `${head}${relief}
uniform vec3 cameraPosition, grid, drowned; uniform sampler2D coast; uniform float coastStep; uniform int mode; // 0 relief, 1 plain, 2 relief with ice-age coast
uniform sampler2D areas; uniform vec4 areaBox; uniform float areaOn, mute; // areaBox: west, north, width, height in degrees
in vec3 vPos; out vec4 color;
float rule(float v, float every, float w) { float d = abs(fract(v / every + 0.5) - 0.5) * every; return 1.0 - smoothstep(0.6 * w, 1.6 * w, d); }
float dry(ivec2 p, ivec2 size) {
  float age = floor(texelFetch(coast, ivec2((p.x + size.x) % size.x, clamp(p.y, 0, size.y - 1)), 0).r * 255.0 / 4.0 + 0.5);
  return age >= 0.5 && age <= coastStep ? 1.0 : 0.0;
}
void main() {
  vec3 n = normalize(vPos), v = vec3(n.x, -n.z, n.y); float lat = asin(clamp(v.z, -1.0, 1.0)), lon = atan(v.y, v.x);
  vec3 c = deep;
  if (mode == 0) c = settle(look(mapA, v), look(mapB, v));
  if (mode == 2) c = look(mapA, v);
  float wet = mode == 1 ? 1.0 : 1.0 - smoothstep(0.5, 0.56, c.r);
  if (mode != 1) c = dress(c);
  vec2 deg = degrees(vec2(lon, lat)); float lonWidth = min(fwidth(deg.x), fwidth(mod(deg.x + 360.0, 360.0)));
  float meridian = abs(deg.y) > 80.0 ? 0.0 : rule(deg.x, 30.0, lonWidth);
  c = mix(c, grid, 0.16 * wet * max(meridian, rule(deg.y, 30.0, fwidth(deg.y))));
  c = mix(c, grid, 0.5 * wet * (1.0 - smoothstep(0.7 * fwidth(deg.y), 1.7 * fwidth(deg.y), abs(deg.y))));
  if (mode == 2) {
    ivec2 size = textureSize(coast, 0); vec2 px = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI) * vec2(size) - 0.5; ivec2 b = ivec2(floor(px)); vec2 f = px - vec2(b);
    float m = mix(mix(dry(b, size), dry(b + ivec2(1, 0), size), f.x), mix(dry(b + ivec2(0, 1), size), dry(b + ivec2(1, 1), size), f.x), f.y);
    float light = dot(c, vec3(0.3, 0.59, 0.11)), dryLand = 1.0 - wet;
    c = mix(c, vec3(0.86, 0.88, 0.76) * (0.42 + 0.6 * light), mute * dryLand);
    c = mix(c, drowned * (0.8 + 0.35 * c.g), m);
    vec2 q = vec2(mod(deg.x - areaBox.x, 360.0) / areaBox.z, (areaBox.y - deg.y) / areaBox.w);
    if (areaOn > 0.0 && q.x <= 1.0 && q.y >= 0.0 && q.y <= 1.0) {
      vec4 a = texture(areas, q); float k = areaOn * dryLand;
      c = c * (1.0 - a.a * k) + a.rgb * (0.5 + 0.66 * light) * k;
    }
  }
  color = vec4(c * shade(dot(n, normalize(cameraPosition - n))), 1.0);
}`

/** A soft rim of light around the globe. */
export const airFragment = /* glsl */ `${head}
uniform vec3 cameraPosition, glow; in vec3 vPos; out vec4 color;
void main() { vec3 ray = normalize(vPos - cameraPosition); float miss = length(cross(cameraPosition, ray)); float a = miss > 1.0 ? 0.42 * pow(clamp((1.07 - miss) / 0.07, 0.0, 1.0), 2.4) : 0.42 * pow(miss, 40.0); color = vec4(glow, a); }`


/** Many small dots: dated finds, languages. Hidden outside their time and behind the horizon. */
export const dotVertex = /* glsl */ `${head}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition; uniform float now_, dotSize; uniform vec4 dotInks[24];
in vec3 position; in vec2 span; in float group_; out vec4 vColor;
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0;
  vec4 ink = dotInks[min(int(group_ + 0.5), 23)]; float facing = dot(position, normalize(cameraPosition - position));
  if (now_ > span.x || now_ < span.y || ink.a <= 0.0 || facing < 0.04) return;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = dotSize; vColor = vec4(ink.rgb, ink.a * smoothstep(0.04, 0.25, facing));
}`
export const dotFragment = /* glsl */ `${head}
in vec4 vColor; out vec4 color;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0, soft = fwidth(r); if (r > 1.0) discard;
  color = vec4(mix(vColor.rgb, vColor.r > 0.8 && vColor.b < 0.5 && vColor.g < 0.2 ? vec3(1.0) : vec3(0.04, 0.16, 0.2), smoothstep(0.62 - soft, 0.62 + soft, r)), vColor.a * (1.0 - smoothstep(1.0 - soft, 1.0, r)));
}`

/** Routes: thin rectangles like the coast, with an even width in screen pixels. */
export const routeVertex = /* glsl */ `${head}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition; uniform float now_; uniform vec2 screen; uniform vec4 routeInks[8]; // rgb and width
in vec2 position; in vec3 a, b; in vec2 run, span; in float ink, dash; out vec3 vInk; out vec2 vRun; out float vAcross;
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (now_ > span.x || now_ < span.y || dot(a, cameraPosition) < 1.01 || dot(b, cameraPosition) < 1.01) return;
  mat4 m = projectionMatrix * modelViewMatrix; vec4 cp = m * vec4(a, 1.0), cq = m * vec4(b, 1.0); vec2 along = (cq.xy / cq.w - cp.xy / cp.w) * screen;
  if (length(along) < 1e-4) along = vec2(1.0, 0.0); along = normalize(along);
  vec4 look = routeInks[int(ink + 0.5)], c = mix(cp, cq, position.x); float w = look.w + 2.0;
  c.xy += (vec2(-along.y, along.x) * position.y + along * (position.x * 2.0 - 1.0) * 0.35) * w / screen * c.w;
  gl_Position = c; vInk = look.rgb; vRun = vec2(mix(run.x, run.y, position.x), dash); vAcross = position.y * w / look.w;
}`
export const routeFragment = /* glsl */ `${head}
uniform float dashes; in vec3 vInk; in vec2 vRun; in float vAcross; out vec4 color;
void main() {
  bool gap = vRun.y > 0.5 && fract(vRun.x * dashes) > 0.62; float edge = gap ? 1.0 : smoothstep(0.8, 1.15, abs(vAcross)); // a pale strip under the line keeps it visible on land and sea
  color = vec4(mix(vInk, vec3(1.0), edge * 0.85), mix(1.0, vRun.y > 0.5 ? 0.72 : 0.5, edge));
}`
