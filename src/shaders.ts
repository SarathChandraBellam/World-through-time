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

/** Where a direction lies on a world map, and how fast that changes from pixel to pixel. */
const spot = /* glsl */ `
struct Spot { vec2 uv, dx, dy; };
Spot spot(vec3 v) {
  v = normalize(v); vec2 uv = vec2(atan(v.y, v.x) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(v.z, -1.0, 1.0)) / PI); float u2 = fract(uv.x + 0.5);
  vec2 dx = dFdx(uv), dy = dFdy(uv); float ex = dFdx(u2), ey = dFdy(u2); // u2 has no jump at 180 degrees
  if (abs(ex) < abs(dx.x)) dx.x = ex; if (abs(ey) < abs(dy.x)) dy.x = ey;
  return Spot(uv, dx, dy);
}`

/** NASA's satellite photo. `book` says which sharper tiles are loaded and where they are in `atlas`; the base map fills in for the rest. */
const photo = /* glsl */ `
uniform sampler2D base, atlas, book; uniform vec2 slots;
vec3 photo(Spot s) {
  vec3 c = textureGrad(base, s.uv, s.dx, s.dy).rgb;
  float pixel = max(length(s.dx * vec2(2.0, 1.0)), length(s.dy * vec2(2.0, 1.0))); // size of a pixel, where the height of the map is 1
  for (int level = 1; level <= 2; level++) {
    float use = 1.0 - smoothstep(1.7, 2.8, pixel * (level == 1 ? 8192.0 : 16384.0)); // tiles have no smaller copies, so they are used only where they are not shrunk
    if (use <= 0.0) continue;
    vec2 at = s.uv * (level == 1 ? vec2(16.0, 8.0) : vec2(32.0, 16.0)); vec4 page = texelFetch(book, ivec2(at) + ivec2(0, level == 1 ? 16 : 0), 0);
    if (page.a > 0.0) c = mix(c, textureLod(atlas, (floor(page.rg * 255.0 + 0.5) + clamp(fract(at), 0.5 / 1024.0, 1.0 - 0.5 / 1024.0)) / slots, 0.0).rgb, page.a * use);
  }
  return c;
}`

/** Reads the ancient height maps: height on the top half of the image, light and shadow on the bottom half. Colours are added here, so that a coast is a sharp line at every zoom. */
const relief = /* glsl */ `
uniform sampler2D mapA, mapB, ramp; uniform float blend;
const float SEA = 128.0 / 255.0;
float smoothRead(sampler2D map, vec2 uv) { // a smooth curve through the points of the map, used when they are far apart on the screen
  vec2 size = vec2(textureSize(map, 0)) * vec2(1.0, 0.5), p = uv * size - 0.5, i = floor(p), f = p - i, g = 1.0 - f;
  vec2 w0 = g * g * g / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3, a = w0 + w1, b = w2 + w3;
  vec2 lo = (i - 0.5 + w1 / a) / size, hi = (i + 1.5 + w3 / b) / size; vec2 edge = vec2(0.5, size.y - 0.5) / size.y;
  lo.y = clamp(lo.y, edge.x, edge.y) * 0.5; hi.y = clamp(hi.y, edge.x, edge.y) * 0.5;
  return a.y * (a.x * textureLod(map, lo, 0.0).r + b.x * textureLod(map, vec2(hi.x, lo.y), 0.0).r) + b.y * (a.x * textureLod(map, vec2(lo.x, hi.y), 0.0).r + b.x * textureLod(map, hi, 0.0).r);
}
/** Height (0 to 1, the sea is at SEA) and light. */
vec2 look(sampler2D map, Spot s) {
  vec2 size = vec2(textureSize(map, 0)) * vec2(1.0, 0.5), half_ = vec2(1.0, 0.5), dx = s.dx * half_, dy = s.dy * half_;
  float y = clamp(s.uv.y, 1.0 / size.y, 1.0 - 1.0 / size.y) * 0.5, near = 1.0 - smoothstep(0.45, 0.8, max(length(s.dx * size), length(s.dy * size)));
  float h = near < 1.0 ? textureGrad(map, vec2(s.uv.x, y), dx, dy).r : 0.0;
  if (near > 0.0) h = mix(h, smoothRead(map, s.uv), near);
  return vec2(h, textureGrad(map, vec2(s.uv.x, y + 0.5), dx, dy).r);
}
/** Blends two dates, so that land which has moved on does not leave a ghost behind. */
vec2 settle(vec2 a, vec2 b) {
  float d = min(a.x, SEA + 0.03) - min(b.x, SEA + 0.03), late = smoothstep(0.72, 1.0, blend), early = smoothstep(0.0, 0.28, blend);
  return mix(a, b, mix(blend, d > 0.0 ? early : late, smoothstep(0.03, 0.12, abs(d))));
}
vec3 tint(vec2 g) {
  float thin = max(fwidth(g.x), 1e-4), land = clamp((g.x - SEA) / thin + 0.5, 0.0, 1.0), px = 0.5 / 256.0;
  vec3 c = mix(textureLod(ramp, vec2(min(g.x, SEA - 0.002) * 255.0 / 256.0 + px, 0.5), 0.0).rgb, textureLod(ramp, vec2(max(g.x, SEA + 0.004) * 255.0 / 256.0 + px, 0.5), 0.0).rgb, land);
  return c * (1.0 + 1.1 * (g.y - SEA));
}`

/** Sunlight from the upper left, a glint on open water and haze near the edge of the globe. */
const light = /* glsl */ `
uniform vec3 sun;
vec3 light(vec3 c, vec3 n, vec3 eye, float wet) {
  float facing = max(0.0, dot(n, eye)), day = smoothstep(-0.25, 0.95, dot(n, sun));
  c *= mix(0.5, 1.1, day);
  c += wet * vec3(0.55, 0.62, 0.66) * 0.2 * pow(max(0.0, dot(n, normalize(sun + eye))), 45.0);
  return mix(c, vec3(0.5, 0.7, 0.96) * mix(0.55, 1.0, day), 0.72 * pow(1.0 - facing, 3.2));
}`

export const pieceVertex = /* glsl */ `${head}${turn}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition; uniform float time_, timeA, timeB;
in vec3 position; in float plate, born, kind; out vec3 vA, vB, vNow, vPos; out float vKind;
void main() {
  if (time_ > born + 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 v = normalize(position), p = flip(turn(v, time_, int(plate)));
  vA = turn(v, timeA, int(plate)); vB = turn(v, timeB, int(plate)); vNow = v; vPos = p; vKind = kind;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`
export const pieceFragment = /* glsl */ `${head}${spot}${photo}${relief}${light}
uniform vec3 cameraPosition; uniform float today; in vec3 vA, vB, vNow, vPos; in float vKind; out vec4 color;
void main() {
  Spot sa = spot(vA), sb = spot(vB); vec2 a = look(mapA, sa), b = blend > 0.0 ? look(mapB, sb) : a, g = vKind > 254.5 ? mix(a, b, blend) : settle(a, b); vec3 c = tint(g);
  if (today > 0.0) c = mix(c, photo(spot(vNow)), today);
  vec3 n = normalize(vPos);
  color = vec4(light(c, n, normalize(cameraPosition - n), 1.0 - smoothstep(SEA - 0.01, SEA, g.x)), vKind > 254.5 ? 1.0 : smoothstep(0.0, 200.0, vKind));
}`

export const plainVertex = /* glsl */ `${head}${turn}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition; uniform float time_; uniform vec3 land[8]; uniform vec3 shelf[8];
in vec3 position; in float plate, born, group_, kind; out vec3 vColor, vPos;
void main() {
  if (time_ > born + 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 p = flip(turn(normalize(position), time_, int(plate)));
  vColor = kind > 0.5 ? land[int(group_)] : shelf[int(group_)];
  vPos = p; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`
export const plainFragment = /* glsl */ `${head}${light}
uniform vec3 cameraPosition; in vec3 vColor, vPos; out vec4 color;
void main() { vec3 n = normalize(vPos); color = vec4(light(vColor, n, normalize(cameraPosition - n), 0.0), 1.0); }`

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
export const seaFragment = /* glsl */ `${head}${spot}${photo}${relief}${light}
uniform vec3 cameraPosition, sea, grid, drowned; uniform sampler2D coast; uniform float coastStep, today; uniform int mode; // 0 relief, 1 plain, 2 today's photo with an ice-age coast or states
uniform sampler2D areas; uniform vec4 areaBox; uniform float areaOn, mute; // areaBox: west, north, width, height in degrees
in vec3 vPos; out vec4 color;
float rule(float v, float every, float w) { float d = abs(fract(v / every + 0.5) - 0.5) * every; return 1.0 - smoothstep(0.6 * w, 1.6 * w, d); }
float dry(ivec2 p, ivec2 size) {
  float age = floor(texelFetch(coast, ivec2((p.x + size.x) % size.x, clamp(p.y, 0, size.y - 1)), 0).r * 255.0 / 4.0 + 0.5);
  return age >= 0.5 && age <= coastStep ? 1.0 : 0.0;
}
void main() {
  vec3 n = normalize(vPos), v = vec3(n.x, -n.z, n.y); float lat = asin(clamp(v.z, -1.0, 1.0)), lon = atan(v.y, v.x), wet = 1.0; vec3 c = sea; Spot here = spot(v);
  if (mode == 0) { vec2 a = look(mapA, here), g = blend > 0.0 ? settle(a, look(mapB, here)) : a; c = tint(g); wet = 1.0 - smoothstep(SEA - 0.01, SEA, g.x); if (today > 0.0) c = mix(c, photo(here), today); }
  if (mode == 2) { c = photo(here); wet = smoothstep(0.03, 0.1, c.b - max(c.r, c.g * 0.9)); }
  vec2 deg = degrees(vec2(lon, lat)); float lonWidth = min(fwidth(deg.x), fwidth(mod(deg.x + 360.0, 360.0)));
  float meridian = abs(deg.y) > 80.0 ? 0.0 : rule(deg.x, 30.0, lonWidth);
  c = mix(c, grid, 0.1 * wet * max(meridian, rule(deg.y, 30.0, fwidth(deg.y))));
  c = mix(c, grid, 0.32 * wet * (1.0 - smoothstep(0.7 * fwidth(deg.y), 1.7 * fwidth(deg.y), abs(deg.y))));
  if (mode == 2) {
    ivec2 size = textureSize(coast, 0); vec2 px = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI) * vec2(size) - 0.5; ivec2 b = ivec2(floor(px)); vec2 f = px - vec2(b);
    float m = mix(mix(dry(b, size), dry(b + ivec2(1, 0), size), f.x), mix(dry(b + ivec2(0, 1), size), dry(b + ivec2(1, 1), size), f.x), f.y);
    float bright = dot(c, vec3(0.3, 0.59, 0.11)), land = 1.0 - wet;
    c = mix(c, vec3(0.8, 0.8, 0.72) * (0.5 + 0.7 * bright), mute * land);
    c = mix(c, drowned * (0.75 + 0.6 * bright), 0.92 * m); wet *= 1.0 - m;
    vec2 q = vec2(mod(deg.x - areaBox.x, 360.0) / areaBox.z, (areaBox.y - deg.y) / areaBox.w);
    if (areaOn > 0.0 && q.x <= 1.0 && q.y >= 0.0 && q.y <= 1.0) {
      vec4 a = texture(areas, q); float k = areaOn * land;
      c = c * (1.0 - a.a * k) + a.rgb * (0.62 + 0.62 * bright) * k;
    }
  }
  color = vec4(light(c, n, normalize(cameraPosition - n), wet), 1.0);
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

/** Routes: thin rectangles like the coast, with an even width in screen pixels. `routes` holds, for each route, how much of it is drawn (in radians) and how strongly. */
export const routeVertex = /* glsl */ `${head}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition; uniform float now_; uniform vec2 screen, routes[64]; uniform vec4 routeInks[8]; // rgb and width
in vec2 position; in vec3 a, b; in vec2 run, span; in float ink, dash, route; out vec3 vInk; out vec4 vRun; out float vAcross;
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vec2 drawn = routes[int(route + 0.5)];
  if (now_ > span.x || now_ < span.y || run.x > drawn.x || dot(a, cameraPosition) < 1.01 || dot(b, cameraPosition) < 1.01) return;
  mat4 m = projectionMatrix * modelViewMatrix; vec4 cp = m * vec4(a, 1.0), cq = m * vec4(b, 1.0); vec2 along = (cq.xy / cq.w - cp.xy / cp.w) * screen;
  if (length(along) < 1e-4) along = vec2(1.0, 0.0); along = normalize(along);
  vec4 look = routeInks[int(ink + 0.5)], c = mix(cp, cq, position.x); float w = look.w + 2.4;
  c.xy += (vec2(-along.y, along.x) * position.y + along * (position.x * 2.0 - 1.0) * 0.35) * w / screen * c.w;
  gl_Position = c; vInk = look.rgb; vRun = vec4(mix(run.x, run.y, position.x), dash, drawn); vAcross = position.y * w / look.w;
}`
export const routeFragment = /* glsl */ `${head}
uniform float dashes, clock; in vec3 vInk; in vec4 vRun; in float vAcross; out vec4 color;
void main() {
  if (vRun.x > vRun.z) discard;
  bool gap = vRun.y > 0.5 && fract(vRun.x * dashes - clock) > 0.62; float edge = gap ? 1.0 : smoothstep(0.85, 1.2, abs(vAcross)); // a white strip under the line keeps it visible on land and sea
  float spark = vRun.w > 0.9 && vRun.y < 0.5 ? smoothstep(0.7, 1.0, fract(vRun.x * dashes * 0.22 - clock * 0.7)) : 0.0; // light that runs along the chosen route
  color = vec4(mix(mix(vInk, vec3(1.0), 0.75 * spark), vec3(1.0), edge), mix(1.0, vRun.y > 0.5 ? 0.6 : 0.85, edge) * vRun.w);
}`

/** Arrowheads: one triangle at the tip of every route, always the same size on the screen. */
export const tipVertex = /* glsl */ `${head}
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition; uniform vec2 screen; uniform vec4 routeInks[8];
in vec3 position; in vec3 tip, back, look; out vec3 vCorner; out vec4 vInk;
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (look.y <= 0.0 || dot(tip, cameraPosition) < 1.01) return;
  mat4 m = projectionMatrix * modelViewMatrix; vec4 p = m * vec4(tip, 1.0), q = m * vec4(back, 1.0); vec2 along = (p.xy / p.w - q.xy / q.w) * screen;
  if (length(along) < 1e-4) return;
  along = normalize(along); vec4 ink = routeInks[int(look.x + 0.5)]; vec2 at = position.xy * (12.0 + 3.4 * ink.w) - vec2(look.z * 2.0, 0.0); // position: along the route, across it
  p.xy += (along * at.x + vec2(-along.y, along.x) * at.y) / screen * p.w;
  gl_Position = p; vInk = vec4(ink.rgb, look.y); vCorner = vec3(gl_VertexID == 0, gl_VertexID == 1, gl_VertexID == 2);
}`
export const tipFragment = /* glsl */ `${head}
in vec3 vCorner; in vec4 vInk; out vec4 color;
void main() { float e = min(vCorner.x, min(vCorner.y, vCorner.z)); color = vec4(mix(vec3(1.0), vInk.rgb, smoothstep(0.07, 0.11, e)), vInk.a); }`
