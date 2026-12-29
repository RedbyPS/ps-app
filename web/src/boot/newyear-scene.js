/* Master: the New Year start-up scene. The same engine rules as the snow (snow-scene.js, whose play() runs this one too):
   every frame is worked out from the time alone, on the graphics chip, so a slow frame never makes anything jump and any
   moment can be drawn again exactly. A city at midnight across black water, out of focus. At the stroke its windows come on
   in one wave, the light climbs the chrome M, and then the city lets go of its lights: they rise, and the night goes up with them.
   The logo is drawn as supplied. Silent. No network. No words in here. */
(function (root) {
'use strict';
/* Seconds. made: what the scene was drawn for; with less cover everything comes that much sooner. edge: how long the night takes
   to go up, the snow's own numbers. softly: how the still picture goes, the moment the app is there. after: how long the last lights drift on over the open app (the first start of the year only). */
var TIME = { made: 2.3, edge: 1.3, phoneEdge: 1.15, after: 2.2, phonePace: 1.5, still: 2.2, softly: .5, stroke: .50 };
var LOGO_GROUND = .803, SHORE = .752;       // where the M stands, and the far shore behind it, in the logo's own picture (0 to 1)

var HEAD = `#version 300 es
precision highp float;
uniform vec2 uRes, uC; uniform float uS, uCity, uT, uU, uEdge, uOn, uLit, uGlow, uSplash, uDpr, uGy, uHy, uFull, uDim;
const float PW = 1.25;
float front(){ return uU < 0. ? 9. : 1.17 - 1.67 * pow(clamp(uU / uEdge, 0., 1.), PW); }     // the night's lower hem: 1.17 is just under the screen, -.5 above it
float frontTime(float y){ return pow(clamp((1.17 - y) / 1.67, 0., 1.), 1. / PW) * uEdge; }
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float hem(vec2 p){ vec2 g = p / uS; return (noise(g * vec2(2.2, 3.) + vec2(3., uU * 1.4)) - .5) * .22 + (noise(g * vec2(6., 5.) + vec2(9., uU * 2.6)) - .5) * .08; }
float cover(vec2 p){ if (uU < 0.) return 1.; float f = front(); return 1. - smoothstep(f - .20, f + .04, p.y / uRes.y + hem(p)); }
vec2 toLogo(vec2 p){ return (p - uC) / uS + .5; }
`;
var QUAD_VS = `
layout(location=0) in vec2 aP; out vec2 vP; uniform vec4 uBox;
void main(){ vP = mix(uBox.xy, uBox.zw, aP * .5 + .5); vec2 c = vP / uRes * 2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.); }`;

/* The night: sky, the city's own glow, the water. */
var SKY = `
vec3 sky(vec2 p){
  float up = (uHy - p.y) / uCity;                                            // 0 at the shore, up into the sky
  float away = abs(p.x - uC.x) / uCity;
  float wide = exp(-away * away * .28);
  vec3 c = mix(vec3(.020, .019, .030), vec3(.007, .007, .013), clamp(up * 1.1, 0., 1.));
  float haze = .72 + .56 * noise(p / uS * vec2(1.5, 3.2) + vec2(uT * .03, 4.));
  c += vec3(.330, .140, .078) * exp(-max(up, 0.) / .15) * haze * wide * uOn;
  c += vec3(.078, .054, .076) * exp(-max(up, 0.) / .46) * haze * wide * (.30 + .70 * uOn);
  return c;
}
vec3 night(vec2 p){
  vec3 c;
  if (p.y < uHy) c = sky(p);
  else {
    float d = (p.y - uHy) / uCity, rip = noise(vec2(p.x / uS * 5., d * 46. - uT * .9)) - .5;
    c = sky(vec2(p.x + rip * uS * .05 * (d * 3. + .1), uHy - (p.y - uHy) * .80 - rip * uS * .02)) * vec3(.46, .44, .50) * exp(-d * 1.25);
    c *= 1. + rip * .5 * smoothstep(0., .12, d);
  }
  vec2 q = toLogo(p), e = (q - vec2(.5, .80)) * vec2(1.0, 1.35);
  c = mix(c, vec3(.1255, 0., .0157), exp(-dot(e, e) * 7.) * .50 * uGlow);     // the logo's own dark red, only close round its feet
  c = mix(c, vec3(.1294, 0., .0157), uSplash);                                // out of the phone's own start screen
  return c;
}
vec3 grain(vec3 c){ return max(c + (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 91.7) - 1.) / 255., 0.); }
`;
var GROUND_FS = HEAD + `in vec2 vP; out vec4 o; ` + SKY + `void main(){ float k = cover(vP); if (k <= 0.) { o = vec4(0.); return; } o = vec4(grain(night(vP)) * k, k); }`;

/* The far houses: only darker shapes against the glow, their edges soft as everything behind the M. */
var HOUSE_VS = HEAD + `
layout(location=0) in vec2 aP; layout(location=1) in vec4 aH; layout(location=2) in float aL; out vec2 vP, vQ; out vec3 vH;
void main(){ float s = .012 + .004 * aL; vec2 w = vec2(aH.y * .5 + s, aH.z * .5 + s);
  vec2 at = vec2(uC.x + aH.x * uCity, uHy - aH.z * .5 * uCity); vQ = aP * w; vH = vec3(aH.y * .5, aH.z * .5, aL);
  vP = at + aP * vec2(1., -1.) * w * uCity; vec2 c = vP / uRes * 2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.); }`;
var HOUSE_FS = HEAD + `in vec2 vP, vQ; in vec3 vH; out vec4 o; ` + SKY + `
void main(){ if (vP.y > uHy) discard; float s = .010 + .004 * vH.z; vec2 d = smoothstep(vH.xy + s, vH.xy - s, abs(vQ)); float a = d.x * (vQ.y < 0. ? 1. : d.y) * mix(.92, .55, vH.z * .5) * (1. - uSplash);
  vec3 c = mix(vec3(.010, .009, .015), sky(vP), .10 + .20 * vH.z); a *= cover(vP); o = vec4(grain(c) * a, a); }`;

/* One window. It is on or off, seen through a lens that is focused on the M; uMirror draws it again in the water; uPass 1 draws only
   the ones that have left, over the M. */
var LIGHT_VS = HEAD + `
layout(location=0) in vec2 aP; layout(location=1) in vec4 aA; layout(location=2) in vec4 aK;
uniform float uMirror, uPass, uStroke;
out vec2 vQ; out vec4 vC; out vec2 vS;
vec3 hue(float h){ return h < .50 ? mix(vec3(1., .56, .24), vec3(1., .74, .46), h * 2.) : h < .80 ? vec3(1., .88, .72) : h < .965 ? vec3(.78, .87, 1.) : vec3(1., .10, .09); }
void main(){
  float seed = aA.w, r = aK.x * uCity, a = aK.z; vec2 p = vec2(uC.x + aA.x * uCity, uHy - aA.y * uCity);
  float age = uStroke - aK.w;                                                 // since this one came on
  float was = step(fract(seed * 91.7), .055), on = max(was * .55, smoothstep(0., .10, age));
  float flash = age > 0. ? exp(-age * 5.5) : 0.;
  a *= on * (.86 + .14 * sin(uT * (1.2 + fract(seed * 17.) * 2.4) + seed * 60.)) * (1. + 1.3 * flash) * (1. - uSplash);
  r *= 1. + .45 * flash;
  float gone = uU < 0. ? -1. : uU - frontTime(p.y / uRes.y) + .10 + .16 * fract(seed * 37.);
  float st = 0., flying = 0.;
  if (uMirror > .5) {
    if (uPass > .5) a = 0.;
    float d = aA.y; p.y = uHy + (d * .60 + .012) * uCity;
    float w = sin(p.y / uCity * 120. - uT * 3.1 + seed * 20.) * .6 + sin(p.y / uCity * 47. - uT * 1.9) * .4;
    p.x += w * (.0035 + d * .010) * uCity; st = r * (2.6 + d * 11.); a *= .46 * exp(-d * 2.3); r *= .92;
    if (uU >= 0.) a *= 1. - smoothstep(0., .22, uU);
  } else if (gone > 0.) {
    float q = fract(seed * 53.3), slow = uFull * step(q, .40) * aA.z;         // these few hundred stay the longest, never the lamps along the shore
    float life = mix(.30 + .42 * fract(seed * 7.7), 1.2 + 1.9 * fract(seed * 29.), slow);
    float v0 = mix(150., 60. + 210. * pow(fract(seed * 5.), 1.6), slow), g = mix(900. + 2600. * fract(seed * 13.), 30. + 90. * fract(seed * 13.), slow);
    float s0 = uS / 800.;
    p.y -= (v0 * gone + .5 * g * gone * gone) * s0;
    p.x += (sin(gone * (1.3 + fract(seed * 3.)) + seed * 40.) - sin(seed * 40.)) * mix(8., 34., slow) * s0 + (aA.x * 60.) * gone * s0 * slow;
    st = min((v0 + g * gone) * s0 * .0055, .014 * uS) * (1. - slow); flying = 1.;
    a *= uPass < .5 ? 0. : (1. - smoothstep(life * .45, life, gone)) * (1. + .5 * exp(-gone * 4.));
    r *= mix(1., .75 + 1.15 * pow(fract(seed * 61.), 3.), slow * smoothstep(0., .8, gone)); a = min(a * mix(1., 1.35, slow), 1.);
  } else if (uPass > .5) a = 0.;
  vec3 c = mix(hue(fract(seed * 23.9)), vec3(1., .70 + .16 * fract(seed * 11.), .42 + .26 * fract(seed * 11.)), .82 * flying * smoothstep(0., .16, gone));   // once in the air they are all of one warm kind
  float rad = max(r, .8 / uDpr);
  vC = vec4(c * (1. + .5 * flash), a * uDim); vec2 ext = vec2(rad * 1.12, rad * 1.12 + st); vQ = aP * ext / rad; vS = vec2(st / rad, aK.y * (1. - .75 * flying));
  vec2 at = p + aP * ext; if (a < .004) at = vec2(-9999.); vec2 s = at / uRes * 2. - 1.; gl_Position = vec4(s.x, -s.y, 0., 1.);
}`;
var LIGHT_FS = `#version 300 es
precision highp float; in vec2 vQ; in vec4 vC; in vec2 vS; out vec4 o;
void main(){
  vec2 q = vQ; float fade = 1. - .6 * abs(q.y) / (1.12 + vS.x); q.y = sign(q.y) * max(abs(q.y) - vS.x, 0.); float d = length(q);
  float disc = (1. - smoothstep(.86, 1.06, d)) * (.72 + .28 * smoothstep(.45, .95, d)), spot = exp(-d * d * 3.4);      // a lens draws an even disc with a slightly brighter rim
  float a = clamp(mix(spot, disc, vS.y) * vC.a * (vS.x > .01 ? fade : 1.), 0., 1.);
  o = vec4(vC.rgb * a, a * .82);
}`;

/* The M, the red light at its feet, and both of them again in the wet ground. */
var MARK_FS = HEAD + `in vec2 vP; out vec4 o; uniform sampler2D uLogo, uMatte; ` + SKY + `
vec3 metal(vec2 q){
  vec3 c = textureGrad(uLogo, q, vec2(1. / (uS * uDpr), 0.), vec2(0., 1. / (uS * uDpr))).rgb;
  float h = clamp((.80 - q.y) / .62, 0., 1.), e = uLit * 1.5 - .25;           // 0 its feet, 1 its shoulders; where the light has climbed to
  float k = smoothstep(h - .02, h + .34, e + .10);
  float band = exp(-pow((h - e + .06) / .13, 2.)) * smoothstep(0., .2, uLit) * (1. - smoothstep(.82, 1., uLit));
  float l = dot(c, vec3(.33));
  return mix(c * c * vec3(.170, .165, .195), c, k) + vec3(1., .80, .58) * l * l * band * .75;
}
void main(){
  vec2 q = toLogo(vP); float gy = ${LOGO_GROUND}, m = textureLod(uMatte, clamp(q, 0., 1.), 0.).r;
  float inside = step(0., min(min(q.x, 1. - q.x), min(q.y, 1. - q.y))); m *= inside;
  float edge = smoothstep(0., .13, min(min(q.x, 1. - q.x), min(q.y, 1. - q.y))) * inside, wide = clamp(textureLod(uMatte, clamp(q, 0., 1.), 2.4).r * 3., 0., 1.);
  vec3 c = vec3(0.); float a = 0.;
  // the wet ground
  if (q.y > gy - .02 && uSplash < .99) {
    float d = q.y - gy, rip = noise(vec2(q.x * 9., d * 60. - uT * .8)) - .5;
    vec2 r = vec2(q.x + rip * (.004 + d * .05), gy * 2. - q.y + .004 + rip * .006); float b = 1. + d * 9.;
    float rm = textureLod(uMatte, r, b).r * step(0., r.y); vec3 rc = textureLod(uLogo, r, b).rgb * mix(.16, 1., clamp(uLit * 1.5 - (gy - r.y), 0., 1.));
    float f = rm * .40 * exp(-max(d, 0.) * 6.5) * smoothstep(-.004, .012, d) * (1. - smoothstep(.26, .45, d)) * (1. - uSplash);
    c = rc * f; a = f * .9;
  }
  vec3 photo = textureGrad(uLogo, q, vec2(1. / (uS * uDpr), 0.), vec2(0., 1. / (uS * uDpr))).rgb;
  vec3 light = max(photo - vec3(.1255, 0., .0157), 0.) * uGlow * edge * inside * (1. - m);
  c += light; a = max(a, clamp(max(light.r, light.g) * .8, 0., 1.));
  c = mix(c, metal(q), m); a = mix(a, 1., m);
  float k = cover(vP); if (a * k < .002) discard; o = vec4(c * k, a * k);
}`;

function create(canvas, opts) {
  opts = opts || {};
  var mode = opts.mode === 'light' || opts.mode === 'still' ? opts.mode : 'full', first = opts.first !== false && mode !== 'still';
  var gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: !!opts.keep, powerPreference: 'default' });
  if (!gl) throw new Error('no WebGL 2');
  var EDGE = !opts.phone ? TIME.edge : first ? TIME.phoneEdge : (root.SnowScene && root.SnowScene.TIME.phoneClear) || TIME.phoneEdge, CLEAR = EDGE + (first ? TIME.after : .35), COVER = opts.cover >= 0 ? opts.cover : TIME.made;
  var pace = Math.min(2.4, Math.max(1, TIME.made / Math.max(COVER, .1)));
  var W = 1, H = 1, S = 1, CS = 1, C = [0, 0], lost = false, gone = false, made = [], splash = opts.splash;
  function onLost(e) { e.preventDefault(); lost = true; }
  canvas.addEventListener('webglcontextlost', onLost);
  function program(vs, fs) { var p = gl.createProgram(); p.s = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(function (x) { var s = gl.createShader(x[0]); gl.shaderSource(s, x[1]); gl.compileShader(s); gl.attachShader(p, s); return s; }); gl.linkProgram(p); return p; }
  function check(p) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('shader: ' + (gl.getProgramInfoLog(p) || '') + p.s.map(function (s) { return gl.getShaderInfoLog(s) || ''; }).join(' '));
    p.s.forEach(function (s) { gl.deleteShader(s); }); p.u = {};
    for (var i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { var a = gl.getActiveUniform(p, i); p.u[a.name] = gl.getUniformLocation(p, a.name); }
  }
  // Asked for together, checked together: the graphics driver builds them side by side.
  var P = { ground: program(HEAD + QUAD_VS, GROUND_FS), house: program(HOUSE_VS, HOUSE_FS), light: program(LIGHT_VS, LIGHT_FS), mark: program(HEAD + QUAD_VS, MARK_FS) };
  Object.keys(P).forEach(function (k) { check(P[k]); });

  function buffer(list) { var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW); made.push(function () { gl.deleteBuffer(b); }); return b; }
  var quad = buffer([-1, -1, 1, -1, -1, 1, 1, 1]);
  function vao(list, parts, size) {
    var b = list && buffer(list), v = gl.createVertexArray(), off = 0; gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    if (b) { gl.bindBuffer(gl.ARRAY_BUFFER, b); parts.forEach(function (n, i) { gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, n, gl.FLOAT, false, size * 4, off * 4); gl.vertexAttribDivisor(i + 1, 1); off += n; }); }
    gl.bindVertexArray(null); made.push(function () { gl.deleteVertexArray(v); }); return v;
  }
  function texture(src) {
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.generateMipmap(gl.TEXTURE_2D);
    made.push(function () { gl.deleteTexture(t); }); return t;
  }
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  var logo = texture(opts.logo), matte = texture(opts.matte);

  // The city: the same one every time. Three rows of houses, the far ones lower, paler and denser. Measured in city heights.
  var state = 20270101; function rnd() { state = (state + 0x6D2B79F5) | 0; var t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  function rn(a, b) { return a + (b - a) * rnd(); }
  var houses = [], lights = [], few = mode === 'light' ? .5 : 1, WIDE = 1.75;
  function light(x, y, size, disc, alpha, delay, stays) { lights.push([x, y, stays ? 0 : 1, rnd(), size, disc, alpha, delay]); }
  [2, 1, 0].forEach(function (row) {
    for (var x = -WIDE; x < WIDE;) {
      var w = rn(.045, .105) * (1 + .25 * (2 - row)), mid = Math.exp(-Math.pow((x + .22) / .55, 2)) + .75 * Math.exp(-Math.pow((x - .62) / .30, 2)) + .45 * Math.exp(-Math.pow((x + 1.05) / .25, 2));
      var tall = Math.pow(rnd(), 2.0), h = [.045 + .10 * rnd() + .10 * tall * mid, .07 + .11 * rnd() + .30 * tall * mid, .06 + .08 * rnd() + .46 * tall * mid][row];
      if (rnd() < [.62, .72, .96][row]) {
        houses.push([row, x + w / 2, w, h, row]);
        var gx = [.0175, .0150, .0125][row], gy = [.0235, .0195, .0160][row], lit = rn(.16, .58) * [1, .95, .9][row], cols = Math.max(1, Math.floor((w - .012) / gx)), rows = Math.floor((h - .012) / gy);
        for (var j = 0; j < rows; j++) {
          var floor = lit * (rnd() < .22 ? 1.9 : rnd() < .4 ? .35 : 1), shift = rn(-.5, .5) * gx;
          for (var i = 0; i < cols; i++) {
            if (rnd() > floor * few) continue;
            var px = x + w / 2 + (i - (cols - 1) / 2) * gx + shift + rn(-.22, .22) * gx, py = .013 + (j + rn(-.26, .26)) * gy, b = Math.pow(rnd(), 2.1), d = Math.abs(px) * .42 + py * .25;
            light(px, py, [.0078, .0060, .0044][row] * (.70 + .75 * b + .25 * rnd()), [.95, .75, .4][row], (.16 + .84 * b) * [1, .88, .72][row], .02 + d + rnd() * .20);
          }
        }
        if (h > .34 && row < 2) { lights.push([x + w / 2, h + .012, 0, .98 / 23.9, .0060, .5, .95, .1]); }     // a red lamp on the tallest roofs
      }
      x += w + rn(-.012, .03);
    }
  });
  for (var i = 0; i < 230 * few; i++) { var x = rn(-WIDE, WIDE); light(x, rn(.002, .012), rn(.0045, .0105), .85, .25 + .75 * Math.pow(rnd(), 1.5), .02 + Math.abs(x) * .42 + rnd() * .12, true); }   // the street along the shore
  for (i = 0; i < 46 * few; i++) { x = rn(-WIDE, WIDE); light(x, rn(-.004, .055), rn(.017, .034), 1, rn(.07, .20), .06 + Math.abs(x) * .42 + rnd() * .2, true); }                    // a few much nearer to the lens
  // From the middle outwards, so a narrow screen draws only the part it can see.
  lights.sort(function (a, b) { return Math.abs(a[0]) - Math.abs(b[0]); }); houses.sort(function (a, b) { return b[0] - a[0]; });
  var lightV = vao([].concat.apply([], lights), [4, 4], 8), houseV = vao([].concat.apply([], houses.map(function (h) { return [h[1], h[2], h[3], 0, h[4]]; })), [4, 1], 5), quadV = vao();

  function resize(w, h, ratio) {
    W = Math.max(1, w); H = Math.max(1, h);
    var most = mode === 'light' ? 1.6e6 : 6.2e6, r = Math.min(mode === 'light' ? 1.25 : W < 600 ? 2.5 : 2, ratio || 1); r = Math.min(r, Math.sqrt(most / (W * H)));
    var pw = Math.round(W * r), ph = Math.round(H * r); if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    S = Math.min(H * .74, W * 1.10); C = [W / 2, H * (W > H ? .475 : .465)]; CS = W > H ? S * 1.0 : S * 1.28;      // the M where the snow has it; on a phone the city is nearer
  }
  function smooth(a, b, v) { v = Math.min(1, Math.max(0, (v - a) / (b - a))); return v * v * (3 - 2 * v); }
  function paint(t, clearAt) {
    if (gone || lost) return false;
    var u = clearAt === undefined || clearAt === null || t < clearAt ? -1 : t - clearAt, k = t * pace;
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (u >= CLEAR) return true;
    var e = splash ? smooth(.02, .85, t) : 1, sz = splash ? splash.size + (S - splash.size) * e : S, at = splash ? [W / 2 + splash.dx + (C[0] - W / 2 - splash.dx) * e, H / 2 + splash.dy + (C[1] - H / 2 - splash.dy) * e] : C;
    var s0 = TIME.stroke, lit = smooth(s0 + .05, s0 + 1.05, k), dark = splash ? smooth(.0, .30, k) : 1;
    var U0 = { uRes: [W, H], uC: at, uS: sz, uCity: CS, uT: t + 6.5, uU: u, uEdge: EDGE, uOn: smooth(s0, s0 + .75, k), uLit: splash ? Math.max(1 - dark, lit) : lit, uGlow: (splash ? 1 - .72 * dark : .28 * smooth(0, .4, k)) + (splash ? .72 * dark : .72) * smooth(s0, s0 + .5, k),
      uSplash: splash ? 1 - smooth(.03, .55, t) : 0, uDpr: canvas.width / W, uGy: at[1] + (LOGO_GROUND - .5) * sz, uHy: C[1] + (SHORE - .5) * S, uFull: first ? 1 : 0, uStroke: k - s0, uDim: 1, uMirror: 0, uPass: 0 };
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, logo); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, matte);
    function use(p, box) { gl.useProgram(p); for (var n in p.u) { var l = p.u[n], v = U0[n]; if (n === 'uLogo') gl.uniform1i(l, 0); else if (n === 'uMatte') gl.uniform1i(l, 1); else if (n === 'uBox') gl.uniform4fv(l, box); else if (typeof v === 'number') gl.uniform1f(l, v); else if (v) gl.uniform2fv(l, v); } }
    function full(p, box) { use(p, box || [0, 0, W, H]); gl.bindVertexArray(quadV); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    var seen = lights.length, half = W / 2 / CS + .03; if (half < WIDE) { var lo = 0; while (lo < seen) { var md = (lo + seen) >> 1; if (Math.abs(lights[md][0]) < half) lo = md + 1; else seen = md; } }
    function windows(mirror, pass) { U0.uMirror = mirror; U0.uPass = pass; use(P.light); gl.bindVertexArray(lightV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, seen); }
    if (u < EDGE) {
      full(P.ground); use(P.house); gl.bindVertexArray(houseV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, houses.length);
      if (u < .25) windows(1, 0);
      windows(0, 0);
      full(P.mark, [at[0] - sz * .5, at[1] - sz * .36, at[0] + sz * .5, Math.min(H, at[1] + sz * .78)]);
    }
    if (u >= 0) windows(0, 1);
    gl.bindVertexArray(null);
    return false;
  }
  return {
    resize: resize, paint: paint, mode: mode, clear: CLEAR, cover: COVER, pace: pace, still: TIME.still, fade: TIME.softly, lights: lights.length,
    /** How much of the night is still over this spot (for words drawn by the page): 1 before the hem gets there, 0 once it has passed. */
    coverAt: function (x, y, t, clearAt) { if (clearAt === undefined || clearAt === null || t < clearAt) return 1; var f = 1.17 - 1.67 * Math.pow(Math.min(1, (t - clearAt) / EDGE), 1.25); return 1 - smooth(f - .24, f + .02, y / H); },
    lost: function () { return lost; },
    dispose: function () { if (gone) return; gone = true; canvas.removeEventListener('webglcontextlost', onLost); made.forEach(function (f) { f(); }); Object.keys(P).forEach(function (k) { gl.deleteProgram(P[k]); }); made = []; var x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); canvas.width = canvas.height = 1; }
  };
}
root.NewYearScene = { create: create, TIME: TIME };
})(typeof self !== 'undefined' ? self : globalThis);
