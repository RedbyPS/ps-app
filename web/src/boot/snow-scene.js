/* Master: the snowy start-up scene. One drawing engine for the Mac, GrapheneOS and the iPhone web app.
   Every frame is worked out from the time alone (nothing is stepped), on the graphics chip, so the page's own work is
   next to nothing, a slow frame never makes the snow jump, and any moment can be drawn again exactly.
   The developer's logo is drawn as supplied. The snow, the haze and the snow that settles are separate layers over and behind it.
   Silent. No network. createSnowScene(canvas, { logo, matte, mode }) -> { resize, paint, frontAt, dispose, lost }. */
(function (root) {
'use strict';

/* The M's real top edge, read from the logo by tools/make-logo-parts.py: a height for every 4 px of its 1254 px picture. */
var EDGE = {"x0":188,"step":4,"top":[390.7,360.6,338.2,324.7,314.8,306.5,299.2,292.6,286.8,282.1,278.0,274.0,270.1,266.4,263.1,260.3,257.6,255.1,252.8,250.8,249.0,247.4,245.9,244.6,243.5,242.6,241.8,241.0,240.3,239.8,239.3,239.2,239.4,239.9,240.1,240.6,241.3,242.1,243.0,244.2,245.4,246.8,248.5,250.3,252.3,254.3,256.4,258.7,261.4,264.3,267.5,271.0,274.7,278.3,282.3,286.7,291.2,296.1,301.3,306.4,311.7,317.3,322.9,328.7,334.6,340.7,346.7,352.6,358.4,364.4,370.5,376.8,383.1,389.5,395.9,402.1,408.2,414.6,421.0,427.4,433.8,440.2,446.6,453.0,459.3,465.6,472.1,478.6,485.0,491.3,497.9,504.5,511.1,517.6,524.2,530.7,537.1,543.7,550.3,556.9,563.2,569.3,575.4,581.3,587.1,592.1,595.9,598.5,600.2,600.8,600.7,599.7,597.7,594.4,590.0,584.6,578.7,572.5,566.3,559.9,553.4,547.0,540.7,534.2,527.7,521.3,514.5,507.9,501.7,495.2,488.6,482.2,475.8,469.4,462.9,456.5,450.1,443.7,437.3,431.0,424.5,418.1,411.8,405.5,399.3,393.0,386.6,380.3,374.2,368.2,362.0,355.8,349.8,343.7,337.8,331.9,326.1,320.4,314.7,309.1,303.7,298.3,293.3,288.5,283.9,279.6,275.7,272.0,268.4,265.2,262.4,259.7,257.0,254.5,252.3,250.3,248.5,246.8,245.4,244.2,243.1,242.1,241.1,240.1,239.3,239.0,239.0,239.0,239.0,239.0,239.1,239.5,240.4,241.4,242.4,243.4,244.5,245.8,247.4,249.2,251.2,253.3,255.6,258.1,260.7,263.6,267.0,270.6,274.2,278.3,282.9,287.9,293.7,300.2,307.8,316.6,327.0,340.8,356.5]};
var LOGO = 1254;

/* Seconds. The scene covers the app for opts.cover at least (each platform has its own one constant: the Mac CakeCore.snowCoverSeconds,
   the phones COVER in snow.ts) and until the app is ready, then one gust carries the night away in clear. It was drawn for `made`
   seconds of cover: with less, the M arrives and the snow settles that much sooner. */
var TIME = { made: 2.3, clear: 1.3, still: 2.6, phoneClear: 1.15, phonePace: 1.5, fade: .24, skip: .2 };

/* How much snow. 1 is the scene as the developer first saw it (23 Dec 2026); change only these for heavier or lighter snow. */
var SNOW = {
  flakes: 1,     // how many are falling: 2 is twice as many
  size: 1,       // how big each one is
  bright: 1,     // how clearly each one shows
  haze: 1,       // the pale haze of far snow in the air
  red: 1,        // the logo's dark red in the night around the M: 0.5 is half, the rest goes to cold near black
  settled: 1     // how thick it lies on the M
};

var NOISE_FS = `#version 300 es
precision highp float;
uniform float uN; out vec4 o;
float h(vec2 p, float s){ p = mod(p, s); vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float v(vec2 p, float s){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h(i,s), h(i+vec2(1,0),s), f.x), mix(h(i+vec2(0,1),s), h(i+vec2(1,1),s), f.x), f.y); }
float fbm(vec2 p, float s){ float a = .5, r = 0.; for (int i = 0; i < 5; i++){ r += a * v(p, s); p = p * 2. + 17.; s *= 2.; a *= .5; } return r / .97; }
void main(){ vec2 p = gl_FragCoord.xy / uN; o = vec4(fbm(p * 6., 6.), fbm(p * 9. + 40., 9.), v(p * 96., 96.), h(gl_FragCoord.xy + 7., uN)); }`;

/* Shared by every pass: where things are, and the gust. */
var COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform vec2 uC; uniform float uS, uT, uU, uCam, uUnit, uLen, uClear, uGlow, uReveal, uDpr, uSplash, uArrive, uHaze, uRed, uBright;
const vec2 DIR = vec2(.9563, .2924);
float along(vec2 p){ return dot(p, DIR) / uLen; }                                   // 0 at the top left corner, 1 at the bottom right
float front(){ return uU < 0. ? -1. : mix(-.42, 1.5, pow(clamp(uU / uClear, 0., 1.), 1.45)); }   // the gust's edge, on the same scale
float frontTime(float s){ return pow(clamp((s + .42) / 1.92, 0., 1.), 1. / 1.45) * uClear; }      // when it gets to s
vec2 toLogo(vec2 p){ return (p - uC) / (uS * uCam) + .5; }
vec2 fromLogo(vec2 q){ return uC + (q - .5) * uS * uCam; }
float glowAt(vec2 q){ vec2 d = vec2(q.x - clamp(q.x, .30, .70), (q.y - .815) * 1.25); float e = dot(d, d) / .0125; return 1. / pow(1. + e, 1.6); }
`;

var QUAD_VS = `
layout(location=0) in vec2 aP; out vec2 vP;
uniform vec4 uBox;
void main(){ vP = mix(uBox.xy, uBox.zw, aP * .5 + .5); vec2 c = vP / uRes * 2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.); }`;

/* What the night looks like at one spot, with the logo in it. Used for the ground and, cut to the M, again in front of the far snow. */
var NIGHT = `
in vec2 vP; out vec4 o;
uniform sampler2D uLogo, uMatte, uNoise;
uniform float uLight;
float rnd(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 photo(vec2 q, float blur){
  if (blur < .02) return textureGrad(uLogo, q, vec2(1. / (uS * uDpr), 0.), vec2(0., 1. / (uS * uDpr))).rgb;
  float r = blur * .016; vec3 c = textureLod(uLogo, q, blur * 4.6).rgb * 2.; float w = 2.;
  for (int i = 0; i < 8; i++){ float a = float(i) * .7854 + .3; c += textureLod(uLogo, q + r * vec2(cos(a), sin(a)), blur * 4.6).rgb; w += 1.; }
  return c / w;
}
// The gust's ragged edge. The night's edge and the powder use the same one, so the M is only ever cut under the powder.
float powder(vec2 p){
  vec2 g = p / uUnit, w = vec2(dot(g, DIR), dot(g, vec2(-DIR.y, DIR.x)));
  float bend = texture(uNoise, w * .0009 - vec2(uU * .5, .4)).r - .5;
  float a = texture(uNoise, w * vec2(.00045, .00085) - vec2(uU * .50, .1) + bend * .05).r;
  float b = texture(uNoise, w * vec2(.0012, .0023) - vec2(uU * 1.2, -.2) + bend * .08).g;
  float e = texture(uNoise, w * vec2(.0032, .0062) - vec2(uU * 2.8, .7)).r;
  return clamp((a * .50 + b * .34 + e * .16 - .5) * 1.25 + .5, 0., 1.);
}
float cover(vec2 p){
  float f = front(); if (f < -.9) return 1.;
  return smoothstep(f - .02, f + .05, along(p) + (powder(p) - .5) * .30);
}
vec3 night(vec2 p, float m){
  vec2 q = toLogo(p), g = p / uUnit;
  // The ground: the logo's own dark red around the M, going down to a cold near black further out. No square edge anywhere.
  vec2 e = abs(q - vec2(.5, .53)) * 2.; float far = length(e * vec2(.88, .95));
  vec3 ground = vec3(.1255, 0., .0157);
  vec3 cold = mix(vec3(.022, .021, .034), vec3(.040, .010, .020), clamp(p.y / uRes.y, 0., 1.));
  float in_ = 1. - smoothstep(.62, 1.75, far);
  vec3 c = mix(cold, ground, clamp(in_ * in_ * (3. - 2. * in_) * (.35 + .65 * uGlow) * mix(uRed, 1., 1. - smoothstep(.75, 1.05, far)), 0., 1.));
  float drift = texture(uNoise, g * .00062 + vec2(-uT * .020, -uT * .012)).r * .62 + texture(uNoise, g * .0017 + vec2(-uT * .045, -uT * .03)).g * .38;
  // Haze in the falling snow, lit red where the glow reaches it.
  c = mix(c, vec3(.1294, 0., .0157), uSplash);                            // out of the phone's own start screen
  float haze = smoothstep(.36, .78, drift) * (1. - uSplash);
  float thick = mix(1., .30, uReveal);
  c += vec3(.070, .078, .104) * haze * thick * uHaze;
  c += vec3(.44, .018, .020) * glowAt(q) * uGlow * (.10 + .34 * haze);
  // The logo as supplied. Its square fades out well before its edges, where it is only the same dark red as the ground.
  float edge = smoothstep(0., .13, min(min(q.x, 1. - q.x), min(q.y, 1. - q.y)));
  if (edge > 0.) {
    float n = clamp((drift - .28) * 1.9, 0., 1.);
    float r = smoothstep(n * .22, n * .22 + .78, uReveal);
    float wide = clamp(textureLod(uMatte, q, 2.4).r * 3., 0., 1.);
    vec3 light = max(photo(q, 0.) - ground, 0.) * (1. - wide * (1. - r));    // the red light on the ground: comes up first
    c += light * uGlow * edge;
    c = mix(c, photo(q, 1. - r), m * r);                                     // the M: through the haze, never recoloured once it is here
  }
  c += (rnd(gl_FragCoord.xy) + rnd(gl_FragCoord.xy + 91.7) - 1.) / 255.;    // no bands in the dark
  return max(c, 0.);
}
float matteAt(vec2 q, float blur){ return (q.x < 0. || q.y < 0. || q.x > 1. || q.y > 1.) ? 0. : textureLod(uMatte, q, blur).r; }
`;
var GROUND_FS = COMMON + NIGHT + `void main(){ float k = cover(vP); if (k <= 0.) { o = vec4(0.); return; } vec2 q = toLogo(vP); o = vec4(night(vP, matteAt(q, (1. - uReveal) * 5.)) * k, k); }`;
var MARK_FS = COMMON + NIGHT + `void main(){ vec2 q = toLogo(vP); float m = matteAt(q, (1. - uReveal) * 5.); float a = m * smoothstep(.25, .95, uReveal); if (a <= .003) discard; float k = cover(vP) * a; o = vec4(night(vP, m) * k, k); }`;

/* The powder on the gust's edge. */
var GUST_FS = COMMON + NIGHT + `void main(){
  float f = front(); vec2 p = vP, g = p / uUnit; float s = along(p);
  vec2 w = vec2(dot(g, DIR), dot(g, vec2(-DIR.y, DIR.x)));
  float n = powder(p), d = s + (n - .5) * .30 - f - .015;
  float core = exp(-d * d / (d > 0. ? .0042 : .0060)), ahead = d > 0. ? exp(-d * d / .022) : exp(-d * d / .075);
  float v = core * .90 + (1. - core) * ahead * smoothstep(.22, .86, n) * .60;
  float grit = texture(uNoise, w * vec2(.010, .022) - vec2(uU * 6., 0.)).b, fine = texture(uNoise, w * vec2(.024, .045) - vec2(uU * 13., .3)).b;
  v *= .74 + .30 * grit + .22 * fine;
  v = clamp(v, 0., .94) * smoothstep(-.42, -.10, f) * (1. - smoothstep(uClear * .66, uClear, uU));
  vec2 q = toLogo(p);
  vec3 c = mix(vec3(.66, .72, .84), vec3(.95, .965, 1.), smoothstep(.25, .75, n * .7 + grit * .3));
  c = mix(c, vec3(1., .30, .30), glowAt(q) * uGlow * .42 * smoothstep(.0, .09, d));
  v += (rnd(gl_FragCoord.xy + uU) - .5) / 200. * step(.004, v);
  o = vec4(c * v, v);
}`;

/* One flake. aK.x is its kind: 0 falling, 1 comes down onto the M, 2 snow lifting off the M, 3 grains in the gust. */
var FLAKE_VS = COMMON + `
layout(location=0) in vec2 aP; layout(location=1) in vec4 aA; layout(location=2) in vec4 aK;
uniform vec2 uWind; uniform float uFall, uStretch;    // how far the wind has carried things (x), and how fast it blows now (y)
out vec2 vQ; out vec4 vC; out vec4 vShape;
void main(){
  float kind = aK.x, z = aA.z, seed = aA.w, k = 1. / z, u = max(uU, 0.);
  float r = aK.y * uUnit * k, soft, alpha = 1.;
  float gust = uU < 0. ? 0. : 1.; vec2 p, vel;
  float push = (560. * pow(u, 2.1) + 60. * u) * uUnit, speed = (1176. * pow(u, 1.1) + 60.) * uUnit;
  float kk = pow(k, .8);
  if (kind < .5) {
    float pad = 60. * uUnit * max(k, 1.); vec2 box = uRes + 2. * pad;
    float s1 = sin(uT * (.7 + fract(seed * 7.1)) + seed * 40.), s2 = sin(uT * (1.7 + fract(seed * 3.3)) + seed * 71.);
    vec2 t = vec2(uWind.x * kk, uFall * uT * k * (.82 + .36 * fract(seed * 11.7))) * uUnit + vec2(s1 * 9. + s2 * 3., s1 * 2.) * uUnit * k + gust * push * DIR * kk;
    p = mod(aA.xy * box + t, box) - pad;
    p = uC + (p - uC) * (1. + (uCam - 1.) * k);
    vel = vec2(uWind.y * kk, uFall * k) * uUnit + gust * speed * DIR * kk;
  } else if (kind < 1.5) {
    float left = aK.w - uT; vec2 at = fromLogo(aA.xy);
    vel = vec2(uWind.y * .8, uFall * .95) * uUnit;
    p = at - vel * left + vec2(sin(left * 2.1 + seed * 30.) * 7., 0.) * uUnit * clamp(left, 0., 1.);
    alpha = left < 0. ? 0. : smoothstep(0., .10, left + .06);
    if (gust > 0.) alpha = 0.;
  } else if (kind < 2.5) {
    vec2 at = fromLogo(aA.xy); float age = uU < 0. ? -1. : uU - frontTime(along(at) - .22 + aK.w * .17);
    float lift = fract(seed * 5.7);
    p = at + (DIR + vec2(0., -.55 * lift)) * uUnit * (150. * lift * age + (500. + 2400. * fract(seed * 13.3)) * age * age) + vec2(0., sin(age * 14. + seed * 50.) * 7. * uUnit * age * 3.);
    vel = (DIR + vec2(0., -.55 * lift)) * uUnit * (150. * lift + 2. * (500. + 2400. * fract(seed * 13.3)) * max(age, 0.));
    alpha = age < 0. ? 0. : smoothstep(0., .03, age) * (1. - smoothstep(.14, .46, age));
  } else {
    float s = front() + aA.x + .10 * sin(u * 3. + seed * 20.); vec2 side = vec2(-DIR.y, DIR.x);
    p = DIR * s * uLen + side * ((aA.y - .5) * (uRes.x * DIR.y + uRes.y * DIR.x) * 1.15 + (uRes.y * DIR.x - uRes.x * DIR.y) * .5);
    p += side * sin(u * 9. + seed * 60.) * 10. * uUnit;
    vel = DIR * speed * 1.25 * kk; alpha = gust * smoothstep(.0, .16, u) * exp(-aA.x * aA.x / .05);
  }
  float coc = k > 1. ? (pow(k, .85) - 1.) * 13. * uUnit : (1. - k) * 1.7 * uUnit;
  float rad = r + coc; soft = clamp(coc / rad, 0., 1.);
  rad = max(rad, .9);
  alpha *= smoothstep(0., .35, uArrive - p.y / uRes.y);                    // after a start screen the first flakes come in from above
  // Snow the gust has passed is carried off with it and thins out over the app.
  if (gust > 0. && kind < 2.5) { float f = front(), s = along(p); alpha *= smoothstep(f - .42, f - .06, s); }
  if (gust > 0.) alpha *= 1. - smoothstep(uClear * .80, uClear, uU);
  alpha *= clamp(pow(r / (r + coc), 1.25) * 1.15, 0., 1.) * aK.z * uBright;
  float bright = mix(.55, 1., smoothstep(.22, .9, k));
  vec2 q = toLogo(p);
  float lit = glowAt(q) * uGlow * exp(-abs(k - 1.) * 1.15);
  float chrome = uReveal * exp(-dot((q - vec2(.5, .48)) * vec2(1.5, 1.7), (q - vec2(.5, .48)) * vec2(1.5, 1.7)) * 3.2);
  vec3 cool = mix(vec3(.62, .70, .86), vec3(.93, .95, 1.), smoothstep(.5, 1.6, k)) * (bright * (.66 + .34 * chrome));
  vC = vec4(mix(cool, vec3(1., .13, .12), clamp(lit * 1.25, 0., .93)) , alpha * (1. + lit * .5));
  float sp = length(vel); vec2 dir = sp > 1. ? vel / sp : vec2(0., 1.);
  float stretch = min(sp * uStretch, uRes.x * .12);
  float grow = 1.25;
  vec2 ext = vec2(rad * grow + stretch, rad * grow);
  vQ = aP * ext / rad; vShape = vec4(stretch / rad, soft, seed, uT * (.6 + fract(seed * 9.) * 1.6) * (fract(seed * 2.) > .5 ? 1. : -1.));
  vC.a *= sqrt(rad * 1.6 / (rad * 1.6 + stretch * .55));
  vec2 at = p + dir * aP.x * ext.x + vec2(-dir.y, dir.x) * aP.y * ext.y;
  if (alpha <= .002) at = vec2(-9999.);
  vec2 c = at / uRes * 2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.);
}`;
var FLAKE_FS = `#version 300 es
precision highp float;
in vec2 vQ; in vec4 vC; in vec4 vShape; out vec4 o;
void main(){
  vec2 q = vQ; q.x /= 1. + vShape.x;                                       // blown snow is a streak with fading ends
  float d = length(q), a = atan(q.y, q.x) + vShape.w, s = vShape.z * 40., in_ = pow(1. - vShape.y, 2.);
  d /= 1. + in_ * .20 * (sin(a * 2. + s) * .5 + sin(a * 3. - s * 2.) * .32 + sin(a * 5. + s * 3.) * .2) - in_ * .08;
  float x = clamp(1. - d * d, 0., 1.);
  float m = mix(1. - smoothstep(.22, 1., d), mix(x * x * (3. - 2. * x), x * x, .35), smoothstep(.1, .6, vShape.y));
  float al = clamp(m * vC.a, 0., 1.);
  o = vec4(vC.rgb * al, al);
}`;

/* The snow that settles: a strip along the M's own top edge, over the logo. aS: x, edge y, the most it holds, a wobble. aP.y: 0 its top, 1 below it. */
var CAP_VS = COMMON + `
layout(location=0) in vec4 aS; layout(location=1) in vec2 aV;
uniform float uSnow;
out vec3 vQ; out vec2 vL;
void main(){
  vec2 q = vec2(aS.x, aS.y); vec2 at = fromLogo(q);
  float s = along(at) + aS.w * .05;
  float gone = uU < 0. ? 0. : smoothstep(0., .17, uU - frontTime(s - .21));
  float grown = clamp(uSnow * 1.4 - .4 * aS.w, 0., 1.); grown = grown * (2. - grown);
  float h = aS.z * grown * (1. - gone);
  float lip = min(h * .50, .017) * (.55 + .9 * aV.y);
  float up = h, down = lip * 1.5 + .020;
  q.y += mix(-up - .004, down, aV.x); q.x += gone * .012;
  vQ = vec3(q.y - aS.y, h, lip); vL = vec2(aS.x, aS.w);
  vec2 c = fromLogo(q) / uRes * 2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.);
}`;
var CAP_FS = COMMON + NIGHT.replace('in vec2 vP;', 'vec2 vP;') + `
in vec3 vQ; in vec2 vL;
void main(){
  float y = vQ.x, h = vQ.y, lip = vQ.z; if (h < .0004) discard;
  vec2 g = vec2(vL.x, y); float soft = min(1., h / .012);
  float n = texture(uNoise, g * vec2(9., 14.)).b, m = texture(uNoise, g * vec2(3.1, 5.)).g, w = texture(uNoise, vec2(vL.x * 5.3, .37)).g;
  float topY = -h * (.93 + .12 * w) + (n - .5) * .0026 * soft, lowY = lip * (.70 + .75 * w) + ((m - .5) * .005 + (n - .5) * .0012) * soft;
  float px = 1. / uS;
  float a = smoothstep(topY - px, topY + .0042, y) * (1. - smoothstep(lowY - .0042, lowY + px, y));
  a *= smoothstep(.0008, .0060, h);
  float t = clamp((y - topY) / max(lowY - topY, .001), 0., 1.);
  vec3 c = mix(vec3(.985, .990, 1.), vec3(.66, .715, .835), smoothstep(.30, 1., t + (m - .5) * .5));
  c *= .955 + .09 * (m - .5) + (n - .5) * .09;
  float shade = (1. - smoothstep(lowY - .002, lowY + .018, y)) * step(0., y) * .50 * smoothstep(.003, .014, h);      // its shadow on the chrome
  vP = fromLogo(vec2(vL.x, .3)); float k = uReveal > .98 ? 1. : smoothstep(.35, .98, uReveal);
  if (uU >= 0.) k *= cover(fromLogo(vec2(vL.x, vQ.x + .3)));
  float al = a + shade * (1. - a);
  o = vec4(c * a, al) * k;
}`;

function createSnowScene(canvas, opts) {
  opts = opts || {};
  var mode = opts.mode === 'light' || opts.mode === 'still' ? opts.mode : 'full';
  var gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: !!opts.keep, powerPreference: 'default' });
  if (!gl) throw new Error('no WebGL 2');
  var CLEAR = opts.phone ? TIME.phoneClear : TIME.clear, COVER = opts.cover >= 0 ? opts.cover : TIME.made,
    pace = opts.phone ? TIME.phonePace : Math.min(2, Math.max(1, TIME.made / Math.max(COVER, .1)));
  var W = 1, H = 1, S = 1, U = 1, C = [0, 0], lost = false, gone = false, made = [];
  function onLost(e) { e.preventDefault(); lost = true; }
  canvas.addEventListener('webglcontextlost', onLost);

  function program(vs, fs) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (x) { var s = gl.createShader(x[0]); gl.shaderSource(s, x[1]); gl.compileShader(s); gl.attachShader(p, s); p.s = (p.s || []).concat(s); });
    gl.linkProgram(p); return p;
  }
  function ready(p) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('shader: ' + (gl.getProgramInfoLog(p) || '') + p.s.map(function (s) { return gl.getShaderInfoLog(s) || ''; }).join(' '));
    p.s.forEach(function (s) { gl.deleteShader(s); });
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    p.u = u; return p;
  }
  // Asked for together, checked together: the graphics driver builds them side by side.
  var QV = COMMON + QUAD_VS, P = { noise: program('#version 300 es\nlayout(location=0) in vec2 aP; void main(){ gl_Position = vec4(aP, 0., 1.); }', NOISE_FS),
    ground: program(QV, GROUND_FS), mark: program(QV, MARK_FS), flake: program(FLAKE_VS, FLAKE_FS), cap: program(CAP_VS, CAP_FS) };
  if (mode !== 'still') P.gust = program(QV, GUST_FS);
  Object.keys(P).forEach(function (k) { ready(P[k]); });

  function buffer(data) { var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); made.push(function () { gl.deleteBuffer(b); }); return b; }
  function vao(set) { var v = gl.createVertexArray(); gl.bindVertexArray(v); set(); gl.bindVertexArray(null); made.push(function () { gl.deleteVertexArray(v); }); return v; }
  function attr(loc, size, stride, off, div) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off); if (div) gl.vertexAttribDivisor(loc, div); }
  var quad = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  var quadV = vao(function () { gl.bindBuffer(gl.ARRAY_BUFFER, quad); attr(0, 2, 0, 0); });

  function texture(src, w, h) {
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    var wrap = src ? gl.CLAMP_TO_EDGE : gl.REPEAT;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (src) gl.generateMipmap(gl.TEXTURE_2D);
    made.push(function () { gl.deleteTexture(t); }); return t;
  }
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  var N = 512, noise = texture(null, N, N), fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, noise, 0);
  gl.viewport(0, 0, N, N); gl.useProgram(P.noise); gl.uniform1f(P.noise.u.uN, N); gl.bindVertexArray(quadV); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.bindTexture(gl.TEXTURE_2D, noise); gl.generateMipmap(gl.TEXTURE_2D);
  var logo = texture(opts.logo), matte = texture(opts.matte);

  // The same snow every time.
  var state = 20261223; function rnd() { state = (state + 0x6D2B79F5) | 0; var t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  function rn(a, b) { return a + (b - a) * rnd(); }
  /* The phone's own start screen shows the M already: { size, dx, dy } is its picture there (CSS px, from the middle of the screen).
     The first frame is that same picture, then the snow comes in and it moves to its place. */
  var splash = opts.splash;
  var few = mode === 'light' ? .45 : 1, far = [], near = [], i, x, z;
  function falling(list, n, z0, z1, pow, s0, s1, al) { for (i = 0; i < n * few * SNOW.flakes; i++) { z = z0 + (z1 - z0) * Math.pow(rnd(), pow); list.push(rnd(), rnd(), z, rnd(), 0, (s0 + (s1 - s0) * Math.pow(rnd(), 2.2)) * SNOW.size, al * rn(.62, 1), 0); } }
  falling(far, 2700, 1.35, 4.6, .8, 2.0, 5.0, .95);
  falling(far, 420, 1.02, 1.35, 1, 1.8, 5.2, 1);
  falling(near, 230, .74, .99, 1, 1.6, 4.8, 1);
  falling(near, 58, .40, .72, .8, 2.8, 6.4, 1);
  falling(near, 15, .20, .36, 1, 4.2, 8.5, .95);

  // The settled snow: how much the edge can hold. Flat places and the hollow of the V hold most, steep sides next to nothing.
  var top = EDGE.top, step = EDGE.step, x0 = EDGE.x0, n = top.length, strip = [], hold = [], wob = [];
  function bump(q, s) { var a = Math.floor(q), f = q - a; f = f * f * (3 - 2 * f); function h(v) { var y = Math.sin((v + s) * 127.1) * 43758.5453; return y - Math.floor(y); } return h(a) * (1 - f) + h(a + 1) * f; }
  for (i = 0; i < n; i++) {
    var a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3), slope = Math.abs((top[b] - top[a]) / ((b - a) * step));
    var s = 1 - Math.min(1, Math.max(0, (slope - .22) / 1.42)); s = s * s * (3 - 2 * s);
    var lump = .72 + .40 * bump(i / 13, 3) + .16 * bump(i / 4.6, 9), end = Math.min(1, i / 9, (n - 1 - i) / 9);
    var hollow = Math.max(0, top[i] - 548) * (.92 + .16 * bump(i / 5, 4));                               // the V fills up level, as a drift does
    var thin = 10 * Math.pow(bump(i / 8.5, 21), 1.6) * (slope < 1.9 ? 1 : 0);
    hold.push(Math.max(s * 35 * lump, hollow, thin) * end * SNOW.settled / LOGO); wob.push(bump(i / 6, 33));
  }
  for (var pass = 0; pass < 3; pass++) for (i = 1; i < n - 1; i++) hold[i] = (hold[i - 1] + 2 * hold[i] + hold[i + 1]) / 4;
  hold[0] = hold[n - 1] = 0;
  for (i = 0; i < n; i++) { x = (x0 + i * step + .5) / LOGO; for (var v = 0; v < 2; v++) strip.push(x, top[i] / LOGO, hold[i], wob[i], v, bump(i / 5.2, 57)); }
  var capB = buffer(new Float32Array(strip)), capV = vao(function () { gl.bindBuffer(gl.ARRAY_BUFFER, capB); attr(0, 4, 24, 0); attr(1, 2, 24, 16); });
  function onEdge() { for (var g = 0; g < 60; g++) { var j = Math.floor(rnd() * n); if (rnd() < hold[j] * LOGO / 34 + .03) return j; } return Math.floor(n / 2); }
  var lift = [], grain = [], j;
  if (mode !== 'still') {
    for (i = 0; i < 90 * few; i++) { j = onEdge(); near.push((x0 + j * step) / LOGO, top[j] / LOGO - hold[j] * .5, rn(.96, 1.04), rnd(), 1, rn(1.8, 3.6), .95, rn(.75, 3.4)); }
    for (i = 0; i < 520 * few; i++) { j = onEdge(); lift.push((x0 + j * step + rn(-4, 4)) / LOGO, top[j] / LOGO - hold[j] * rnd(), rn(.8, 1.15), rnd(), 2, rn(.8, 2.9), rn(.45, .95), rnd()); }
    for (i = 0; i < 1500 * few; i++) { var o = (rnd() + rnd() + rnd() - 1.5) * .42; grain.push(o - .03, rnd(), i % 9 ? rn(.75, 2.4) : rn(.42, .7), rnd(), 3, rn(.8, 3.1), rn(.25, .85), 0); }
  }
  function flakes(list) { var b = buffer(new Float32Array(list)); return { n: list.length / 8, v: vao(function () { gl.bindBuffer(gl.ARRAY_BUFFER, quad); attr(0, 2, 0, 0); gl.bindBuffer(gl.ARRAY_BUFFER, b); attr(1, 4, 32, 0, 1); attr(2, 4, 32, 16, 1); }) }; }
  var F = { far: flakes(far), near: flakes(near), lift: flakes(lift), grain: flakes(grain) };

  function resize(w, h, ratio) {
    W = Math.max(1, w); H = Math.max(1, h);
    var cap = mode === 'light' ? 1.25 : 2, most = mode === 'light' ? 1.6e6 : 6.2e6, r = Math.min(cap === 2 && W < 600 ? 2.5 : cap, ratio || 1);
    r = Math.min(r, Math.sqrt(most / (W * H)));
    var pw = Math.round(W * r), ph = Math.round(H * r);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    // The M is about half the height of a wide screen, and most of the width of a phone.
    S = Math.min(H * .74, W * 1.10); U = S / 800; C = [W / 2, H * (W > H ? .475 : .465)];
  }
  function smooth(a, b, v) { v = Math.min(1, Math.max(0, (v - a) / (b - a))); return v * v * (3 - 2 * v); }
  function len() { return W * .9563 + H * .2924; }

  function paint(t, clearAt) {
    if (gone || lost) return false;
    var u = clearAt === undefined || clearAt === null || t < clearAt ? -1 : t - clearAt, T = t + 6.5;
    if (u >= CLEAR) { gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return true; }
    // The wind: a steady drift and two slow swells. Its distance is the exact sum of its speed, so nothing ever jumps.
    var windAt = 30 * T - 34 / .83 * Math.cos(.83 * T) - 16 / 1.9 * Math.cos(1.9 * T + 1), wind = 30 + 34 * Math.sin(.83 * T) + 16 * Math.sin(1.9 * T + 1);
    var e = splash ? smooth(.02, .85, t) : 1, sz = splash ? splash.size + (S - splash.size) * e : S, at = splash ? [W / 2 + splash.dx + (C[0] - W / 2 - splash.dx) * e, H / 2 + splash.dy + (C[1] - H / 2 - splash.dy) * e] : C;
    var U0 = { uRes: [W, H], uC: at, uS: sz, uSplash: splash ? 1 - smooth(.05, .9, t) : 0, uArrive: splash ? t * 2.4 - .05 : 9, uT: T, uU: u, uCam: 1 + .045 * (1 - Math.exp(-t / 2.4)), uUnit: U, uLen: len(), uClear: CLEAR,
      uGlow: (splash ? 1 : smooth(.05, .95, t * pace)) * (1 - .06 * smooth(0, 1, t) * (1 - Math.sin(T * 1.3))), uReveal: splash ? 1 : smooth(.18, 1.30, t * pace), uLight: mode === 'light' ? 1 : 0,
      uWind: [windAt, wind], uFall: 92, uStretch: u < 0 ? .010 : .010 + .003 * smooth(0, .5, u), uDpr: canvas.width / W, uHaze: SNOW.haze, uRed: SNOW.red, uBright: SNOW.bright, uSnow: 1 - Math.exp(-Math.max(0, t * pace - .55) / 1.05) };
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, logo); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, matte); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, noise);
    function use(p, box) {
      gl.useProgram(p); var k, v, loc;
      for (k in p.u) { loc = p.u[k]; if (k === 'uLogo') gl.uniform1i(loc, 0); else if (k === 'uMatte') gl.uniform1i(loc, 1); else if (k === 'uNoise') gl.uniform1i(loc, 2); else if (k === 'uBox') gl.uniform4fv(loc, box); else { v = U0[k]; if (typeof v === 'number') gl.uniform1f(loc, v); else if (v) gl.uniform2fv(loc, v); } }
    }
    function full(p, box) { use(p, box || [0, 0, W, H]); gl.bindVertexArray(quadV); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    function snow(f) { if (!f.n) return; use(P.flake); gl.bindVertexArray(f.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.n); }
    full(P.ground);
    snow(F.far);
    var h = sz * U0.uCam / 2;
    if (U0.uReveal > .2) full(P.mark, [at[0] - h * .74, at[1] - h * .66, at[0] + h * .74, at[1] + h * .64]);
    if (U0.uSnow > 0) { use(P.cap); gl.bindVertexArray(capV); gl.drawArrays(gl.TRIANGLE_STRIP, 0, n * 2); }
    if (u >= 0) snow(F.lift);
    snow(F.near);
    if (u >= 0 && P.gust) { full(P.gust); snow(F.grain); }
    gl.bindVertexArray(null);
    return false;
  }

  return {
    resize: resize, paint: paint, mode: mode, clear: CLEAR, cover: COVER, pace: pace,
    /** How much of the night is still over this spot (for words drawn by the page): 1 before the gust, 0 once it has passed. */
    coverAt: function (x, y, t, clearAt) {
      if (clearAt === undefined || clearAt === null || t < clearAt) return 1;
      var f = -.42 + 1.92 * Math.pow(Math.min(1, (t - clearAt) / CLEAR), 1.45); return smooth(f - .02, f + .14, (x * .9563 + y * .2924) / len());
    },
    lost: function () { return lost; },
    /** Frees everything the scene made on the graphics chip. */
    dispose: function () {
      if (gone) return; gone = true; canvas.removeEventListener('webglcontextlost', onLost);
      made.forEach(function (f) { f(); }); Object.keys(P).forEach(function (k) { gl.deleteProgram(P[k]); }); made = [];
      var e = gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); canvas.width = canvas.height = 1;
    }
  };
}

/* Plays it once. o: logo, matte (decoded pictures), mode, phone, size() -> [w, h, ratio], and what to tell the app:
   make (another scene to play by the same rules: newyear-scene.js), shown (the first frame is drawn), ask (is the app ready? answer with ready(); askAt: not before this many seconds), clearing (the gust starts: clicks go
   through to the app from here), frame(how far the arrival is, coverAt), done (all over, everything is freed). ready(), skip() and stop() can come at any time. */
function play(canvas, o) {
  var sc = (o.make || createSnowScene)(canvas, o), still = sc.mode === 'still', STILL = sc.still || TIME.still, light = sc.mode === 'light', start = 0, t = 0, readyAt, clearAt, raf = 0, over = false, told = {}, last = -1, stats = { frames: 0, worst: 0, slow: 0 };
  function tell(k, a) { if (told[k]) return; told[k] = true; if (o[k]) o[k](a); }
  function size() { var s = o.size(); sc.resize(s[0], s[1], light ? Math.min(1.25, s[2]) : s[2]); }
  function end() { if (over) return; over = true; cancelAnimationFrame(raf); if (o.auto !== false) root.removeEventListener('resize', onSize); tell('clearing'); tell('done', stats); setTimeout(sc.dispose, 250); }   // the app takes the picture away first: a freed canvas can show white for a moment
  function fade(sec) { if (over || told.fading) return; told.fading = true; tell('clearing'); var a = canvas.animate && canvas.animate([{ opacity: getComputedStyle(canvas).opacity }, { opacity: 0 }], { duration: sec * 1000, easing: 'ease-out', fill: 'forwards' }); if (o.fading) o.fading(sec); setTimeout(function () { end(); if (a) a.cancel(); }, sec * 1000 + 20); }   // in a worker the page fades it
  function onSize() { if (over) return; size(); sc.paint(still ? STILL : t, clearAt); }
  function tick(now) {
    if (over) return;
    if (sc.lost()) { end(); return; }
    if (!start) start = now;
    if (light && last >= 0 && now - last < 30) { raf = requestAnimationFrame(tick); return; }      // Low Power: half the frames
    if (last >= 0) { var gap = now - last; stats.frames++; if (gap > stats.worst) stats.worst = gap; if (gap > 25) stats.slow++; }
    last = now; t = (now - start) / 1000;
    if (t >= (o.askAt || 0)) tell('ask');
    if (clearAt === undefined && readyAt !== undefined && t >= sc.cover) clearAt = t;
    if (clearAt !== undefined) tell('clearing');
    var gone = sc.paint(t, clearAt);
    if (o.frame) o.frame(t * sc.pace, function (x, y) { return sc.coverAt(x, y, t, clearAt); });
    if (gone) { end(); return; }
    raf = requestAnimationFrame(tick);
  }
  size(); sc.paint(still ? STILL : 0);
  if (o.auto !== false) root.addEventListener('resize', onSize);
  tell('shown');
  if (still) { if (o.frame) o.frame(STILL, function () { return 1; }); tell('ask'); } else raf = requestAnimationFrame(tick);
  return {
    ready: function () { if (readyAt !== undefined || over) return; readyAt = t; if (still) fade(sc.fade || TIME.fade); },
    skip: function () { fade(TIME.skip); },
    /** Low Power was found out after the start: half the frames and a smaller picture from here on. */
    light: function () { if (!light && !still && !over) { light = true; onSize(); } }, stop: end, stats: stats, resize: onSize
  };
}
root.SnowScene = { create: createSnowScene, play: play, TIME: TIME, SNOW: SNOW };
})(typeof self !== 'undefined' ? self : globalThis);
