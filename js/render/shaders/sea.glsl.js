/**
 * GLSL for the open sea and its surf (render/sea.js; the physics: geo/waves.js; which water, and how far from the shore: geo/surf.js).
 *
 * The water is a mesh of its own that really moves, over the terrain's. Out at sea a few trains of waves cross it, the swell's and the
 * wind's. Off a beach each wave turns to the shore, slows down and steepens, breaks where the water is 1.3 times as deep as it is high, and
 * runs in white; its foam thins to lace, the last of it slides up the sand and back and leaves it dark and shining.
 * No two waves are alike, and every seventh or so is larger.
 */
import { FRAG_HEAD, VIEW_CHUNK, WET_CHUNK, SEA_CHUNK, PROJECT_CHUNK } from './scenery.glsl.js';
import { RINGS_CHUNK } from './rain.glsl.js';

const WAVES_CHUNK = /* glsl */`
uniform sampler2D uShore;  // geo/surf.js: metres from the shore (out to sea above 0), the way out (xy), how sandy the shore there is
uniform sampler2D uSeaH;   // the swell there, the wind's waves there (parts of uSeaM.xy), how much of the water is this sea (a harbour's is the ground's)
uniform vec4 uSea;         // the still water's level (local m); the period (s); how many waves have come in; how far it all has risen, 0…1
uniform vec4 uSeaM;        // the highest swell and wind waves (m); how far a usual wave runs up the sand (m), and how long that takes (s)
uniform vec2 uWay;         // the way it comes in, waves a metre: along a shore they stay as far apart as they were out at sea, so they come in aslant
uniform vec4 uTrain[TRAINS];   // the trains out at sea, the swell's three first: rad/m (xy), turn (rad), height of the crest (m)
vec4 shoreAt(vec2 p) { return textureLod(uShore, sign(p) * log2(max(1.0 + abs(p) / 40.0, vec2(1.0))) * 0.0843066 + 0.5, 0.0); }
vec3 sharesAt(vec2 p) { vec3 s = textureLod(uSeaH, p / 4800.0 + 0.5, 0.0).xyz; return vec3(s.xy * uSea.w, smoothstep(0.3, 1.0, s.z)); }
// How large wave n is there, in significant heights: about 0.65, the seventh or so more, and along its crest in places higher and lower.
float sizeOf(vec2 p, float n) { return (0.62 + 0.20 * sin(n * 0.9)) * max(3.4 * textureLod(uDetail, (p + uWalk) / 610.0 + n * vec2(0.3819, 0.7236), 2.0).g - 0.60, 0.25); }
// The place on the shore a wave at p comes to; and how many have reached it. (Asked there, the wave and its wash agree.)
vec2 ashore(vec2 p, vec4 S) { return p - S.yz / max(length(S.yz), 0.05) * clamp(S.x, -40.0, 40.0); }
float comes(vec2 p) { p += uWalk; return uSea.z - dot(uWay, p) + 1.3 * (textureLod(uDetail, p / 640.0, 4.0).g - 0.48); }
// The wave that comes in at p. x: its height over the still water, y: how fast that rises on the way out; z: which wave it is; w: where in it, −0.5…0.5, 0 the crest, above 0 behind it.
// least: no slope within fewer metres (the mesh is no finer). most: the highest a wave stands here before it breaks (m); way: 1 near the shore … 0 where the trains are;
// steep: how high waves of a size of 1 are in parts of that.
vec4 breaker(vec2 p, vec4 S, float hs, float least, out float most, out float way, out float steep) {
    float D = max(S.x, 0.0), c = pow(max(D, 0.0) + 0.02, 0.3333333), h = mix(1.4 + 0.12 * D, 0.10 * c * c, S.w);
    most = 0.78 * h;
    way = 1.0 - smoothstep(1.4, 3.0, D / (pow(max(13.0 * hs, 0.0), 1.5) + 18.0));
    steep = hs * pow(clamp(3.0 / h, 1.0, 3.0), 0.25) / max(most, 0.02);
    if (way <= 0.0) return vec4(0.0);                        // (out where the trains are none has begun)
    float c3 = pow(max(D, 0.0) + 3.0, 0.3333333), at = comes(ashore(p, S)) + 1.5145 * (c3 * c3 - 2.08008) / uSea.y, n = floor(at + 0.5), q = at - n;
    float tall = steep * max(most, 0.02) * sizeOf(p, n);
    // Steep in front the nearer it is to breaking, long behind.
    float per = 1.0097 / (c3 * uSea.y), wide = max(q < 0.0 ? mix(0.15, 0.04, smoothstep(0.35, 0.95, tall / most)) : 0.16, least * per), g = q / wide, a = min(tall, most) * way * exp(-g * g);
    return vec4(a - 0.27 * min(tall, most) * way, a * -2.0 * g / wide * per, n, q);
}
// No train is as regular as its sum: where p lies in them (xy; crests bend, short ones wander too, or they would weave a cloth), and how high two halves
// of them stand there (zw; waves go in groups). gust: how much of the wind there is there.
float gust = 1.0;
vec4 stirred(vec2 p) {
    p += uWalk;
    vec2 n = vec2(textureLod(uDetail, p / 1900.0, 3.0).g, textureLod(uDetail, p.yx / 1500.0 + 0.3, 3.0).g);
    gust = 0.5 + textureLod(uDetail, p / 310.0 + 0.6, 2.0).g;
    return vec4(p + 75.0 * (n - 0.48) + vec2(17.0, -13.0) * (gust - 0.98), 2.8 * n.yx - 0.34);
}
// What is left of the trains near the shore: the swell's (x), the wind's (y).
vec2 trainsLeft(float d, float sand, float way) { return mix(vec2(1.0), vec2(1.0 - way, 1.0 - 0.8 * way), sand) * smoothstep(-1.0, 10.0, d); }
`;

export const SEA_VERT = /* glsl */`
varying vec3 vP;
uniform sampler2D uDetail;
uniform vec2 uWalk;        // winter.glsl.js
uniform float uGrow;       // the mesh: how much farther out each ring lies (geo/surf.js MESH)
uniform float uAfloat;     // 1: the viewer is out on the water, and no wave shall go over the eye
${PROJECT_CHUNK}
${WAVES_CHUNK}
void main() {
    vec2 p = position.xy, H = sharesAt(p).xy;
    vec4 S = shoreAt(p);
    float r = length(p), cell = r * uGrow * (r < 200.0 ? 1.0 : r < 700.0 ? 1.8 : 4.0), most, way, steep, z = breaker(p, S, length(H * uSeaM.xy), 1.4 * cell, most, way, steep).x;
    vec2 left = trainsLeft(S.x, S.w, way) * H;
    vec4 a = stirred(p);
    // (None that the mesh is too coarse for: it would stand there in shards.)
    for (int i = 0; i < min(TRAINS, 7); i++) z += uTrain[i].w * (i < 3 ? left.x : left.y) * a[2 + (i & 1)] * cos(dot(uTrain[i].xy, a.xy) - uTrain[i].z) * (1.0 - smoothstep(0.8, 2.2, cell * length(uTrain[i].xy)));
    z *= 1.0 - 0.8 * uAfloat * (1.0 - smoothstep(6.0, 70.0, r));
    // (On the sand it is a film; at a wall and into a cliff it runs level.)
    z *= mix(0.3 + 0.7 * smoothstep(0.0, 6.0, S.x), 1.0, S.w);
    z += uSea.x - dot(p, p) * 6.727e-8;
    vP = vec3(p, S.x < 1.0 && S.w > 0.4 ? max(z, min(position.z + 0.02, uSea.x + 0.17 * uSeaM.z + 0.6)) : z);
    gl_Position = sceneryClip(vP);
    // (There the ground's own mesh, coarser, would show through.)
    float w = gl_Position.w, b = (1.0 - smoothstep(9.0, 16.0, S.x)) * (0.018 * w + 0.02);
    gl_Position.z -= 0.225 * b / max(w - b, 0.25);
}
`;

/** FILM: only what lies on the sand, water a hand deep and what it leaves. */
export const SEA_FRAG = /* glsl */`
${FRAG_HEAD}
uniform vec3 uKeyGlint;
uniform vec3 uKeyDisc;
uniform vec3 uWave;
uniform float uLaid;
uniform float uFree;       // 1: no house stands out in this water
uniform vec2 uRain;
uniform float uSeaT;       // seconds
uniform vec4 uSeaCol;      // what the depth sends back; how murky it is
uniform vec3 uSandCol;
uniform vec4 uThen[TRAINS]; // what turns each train back to where it stood a moment ago (xy: cosine and sine) and before that (zw)
uniform sampler2D uLace;   // foam: how far from the threads of a net, coarse (r) and fine (g)
${RINGS_CHUNK}${WET_CHUNK}${SEA_CHUNK}${WAVES_CHUNK}
// How far up the sand (m) the edge of wave n's water stands t seconds after it came; it ends a little under the still water's edge.
float tongue(vec2 p, float n, float t, out float top) {
    top = 1.35 * uSeaM.z * uSea.w * sizeOf(p, n) * (0.55 + 0.95 * textureLod(uDetail, (p + uWalk) / 150.0 + n * vec2(0.71, 0.29), 1.0).g);
    float x = clamp(t / uSeaM.w, 0.0, 1.0), up = 1.0 - x / 0.34, back = (x - 0.34) / 0.66;
    return top * (x < 0.34 ? 1.0 - up * up : 1.0 - 1.25 * back * back);
}
// White where c of the water is foam: solid, then a net that opens, then threads. (soft: a pixel's width in it.)
float laced(float c, float net, float soft) { soft = min(soft, 0.9 * c + 0.01); return smoothstep(0.0, 0.06, c) * (1.0 - smoothstep(1.12 * c - soft, 1.12 * c + soft, net)); }
// The sky's light there and the lamps'.
vec3 roundAt(vec2 p) { return (uAmbient * 0.95 * uSettle + uGlowCol * 0.28 * uGlow.z + skyglowGround() * 4.0 + (uNightK > 0.0 ? LAMP * coverAt(p).a * uNightK * 1.2 : vec3(0.0))) * cool() + uFlash.rgb * 0.30; }
void main() {
#ifdef FILM
    vec3 v = vP - uEye.xyz, e = normalize(v), dW = uEast * e.x + uNorth * e.y + uUp * e.z;
    float r = length(v);
    if (uProbe < 0.5) landLight(dW, clamp(e.z, -1.0, 0.0));
#else
${VIEW_CHUNK}
#endif
    vec2 p = vP.xy, gx = dFdx(p), gy = dFdy(p), out1, slope = vec2(0.0), flat1 = normalize(e.xy + 1e-4);
    vec3 here = sharesAt(p);
    vec2 H = here.xy;
    vec4 S = shoreAt(p);
    float px = max(length(gx), length(gy)), grain1 = min(length(gx), length(gy)) + 0.08 * px, near = 1.0 - smoothstep(0.03, 0.6, px), d = S.x, sand = smoothstep(0.35, 0.65, S.w), hs = length(H * uSeaM.xy);
    float T = uSea.y, c = 0.0, age = 0.0, way = 1.0, over = 1.0, wet = 0.0, gloss = 1.0, film = 0.0;
    out1 = S.yz / max(length(S.yz), 0.05);

    // ---- the edge on the sand ---
    float rim = 0.0;
    if (sand > 0.0 && d < 0.6 * uSeaM.z) {
        float x = -d, at = comes(ashore(p, S)), n = floor(at), t = (at - n) * T, X, Y, e1 = tongue(p, n, t, X), e0 = tongue(p, n - 1.0, t + T, Y), edge = max(max(e1, e0), 3.0 - pow(max(max(T - t, 0.0) / 1.5145 + 2.08008, 0.0), 1.5)), soft = max(px, 0.04);      // (or the next one, still coming in)
        over = smoothstep(-soft, soft, edge - x);
        // When the water left it: the later of two waves that reached so high.
        float gone = 30.0;
        if (Y > x) gone = min(gone, t + T - uSeaM.w * (0.34 + 0.66 * sqrt(max((1.0 - x / Y) / 1.25, 0.0))));
        if (X > x && t > 0.34 * uSeaM.w) gone = min(gone, t - uSeaM.w * (0.34 + 0.66 * sqrt(max((1.0 - x / X) / 1.25, 0.0))));
        gloss = 0.25 + 0.75 * exp(-max(gone, 0.0) / 4.0);
        wet = 1.0 - smoothstep(0.75, 1.25, x / (1.15 * uSeaM.z * uSea.w + 0.01) + 0.5 * (textureLod(uDetail, (p + uWalk) / 23.0, 1.0).g - 0.48));
        film = smoothstep(-1.5, 1.0, x);
        // It comes up white, some metres deep, and leaves a line where it turned.
        float since = (e1 >= e0 ? t : t + T) / uSeaM.w;
        rim = (1.0 - smoothstep(0.0, mix(0.6 + 5.0 * hs, 0.35 + 0.4 * hs, smoothstep(0.08, 0.40, since)), edge - x)) * mix(1.0, 0.10, smoothstep(0.30, 0.85, since));
        rim = max(rim, 0.55 * exp(-3.2 * since)) * film * min(3.0 * hs + 0.2, 1.0);
        // (It does not climb a bank steeper than sand lies.)
        float climb = 1.0 - smoothstep(0.7, 1.3, (vP.z - uSea.x + dot(p, p) * 6.727e-8) / (0.12 * uSeaM.z + 0.3));
        over *= climb;
        wet *= climb;
    }
    wet = max(over, wet) * sand;
    vec3 round = vec3(0.0), col = vec3(0.0);
    float mirrorK = 0.0, shadow = 0.0;
#ifdef FILM
    if (wet <= 0.004) { gl_FragColor = vec4(0.0); return; }      // (discard would keep the depth test waiting for every pixel)
#else
    round = roundAt(p);
    // (What is so far from the shore, on the way to the Sun, that nothing there reaches up into its light needs no look at the shadows.)
    float way1 = max(d, 0.0), high = 1.5 * uTopM * length(uKeyDir.xy) / max(uKeyDir.z, 0.02);
    if (uFree > 0.5) for (int i = 0; i < 3; i++) if (way1 < high) way1 += max(shoreAt(p + normalize(uKeyDir.xy + 1e-5) * way1).x, 0.0);
    shadow = sunOn(vP, vec3(0.0, 0.0, 1.0), uFree > 0.5 && way1 >= high);
    float most = 0.02, steep = 0.0, eta = 0.0, total = 0.0, held = 0.0, fine = 0.0, rough = 0.0, clean = 0.0, drop = 0.0, ring = 1.0, milky = 0.0, U = uWave.z;
    vec3 m = vec3(0.0, 0.0, 1.0);
    if (film < 1.0) {                                        // (up on the sand nothing of the sea itself is left)
    vec4 b = breaker(p, S, hs, 0.0, most, way, steep);
    vec4 at4 = stirred(p);
    vec2 left = trainsLeft(d, S.w, way) * H;
    slope = out1 * b.y;
    // The trains: those shorter than two pixels are no longer drawn, but as steep: they widen the Sun's path and break what is mirrored.
    eta = b.x;
    total = seaSlope(U, 0.4 + 0.6 * smoothstep(0.0, 0.3, H.y), 1.0);
    vec4 wind = vec4(0.0, 0.0, 0.0, 1e-6);                   // (the wind's waves: how high they stand, stood a moment ago and before that, and their mean square)
    for (int i = 0; i < TRAINS; i++) {
        vec4 t = uTrain[i];
        float f = 1.0 - smoothstep(0.8, 2.4, abs(dot(t.xy, gx)) + abs(dot(t.xy, gy)));
        if (f <= 0.0) continue;
        float a = t.w * at4[2 + (i & 1)], turn = dot(t.xy, at4.xy) - t.z, l = i < 3 ? left.x : left.y, C = cos(turn), N = sin(turn), s = a * l * length(t.xy) * f;
        eta += a * l * C;
        slope -= t.xy * a * l * f * N;
        held += 0.5 * s * s;
        if (i > 2) { a *= f; wind += a * vec4(C, C * uThen[i].x - N * uThen[i].y, C * uThen[i].z - N * uThen[i].w, 0.5 * a); }
    }
    // The chop between them, down to ripples: short crests across the wind, that run before it a little to either side, in gusts.
    float rest = max(total - held, 0.3 * total), chop = 1.0 - smoothstep(0.5, 5.0, px);
    if (chop > 0.0) {
        vec2 q = downwind(p), a = q + 0.22 * q.yx, b1 = q - 0.27 * q.yx, t = vec2(uSeaT, 0.0);
        vec2 ex = turned(gx), ey = turned(gy), o1 = vec2(1.0) / vec2(27.0, 59.0), o2 = vec2(1.0) / vec2(13.0, 29.0), o3 = vec2(1.0) / vec2(5.3, 12.1), o4 = vec2(1.0) / vec2(1.41, 2.7);
        vec4 n = vec4(textureGrad(uDetail, (a - 2.2 * t) * o1, ex * o1, ey * o1).g, textureGrad(uDetail, (b1 - 1.6 * t) * o2 + 0.4, ex * o2, ey * o2).g, 0.48, 0.48) - 0.48;
        if (near > 0.0) n.zw = vec2(textureGrad(uDetail, (a - 1.1 * t) * o3 + 0.7, ex * o3, ey * o3).g, textureGrad(uDetail, (b1 - 0.45 * t) * o4 + 0.2, ex * o4, ey * o4).g) - 0.48;
        vec2 s = vec2(2.1 * (n.x + n.y), 1.5 * (n.x - n.y)) * chop + vec2(3.0 * n.z + 4.2 * n.w, 2.3 * n.z - 3.2 * n.w) * near;
        // The grain on it, ripples a hand wide: it is what makes water sharp to look at. (Slow, as short waves are; the picture is a mean of several frames.)
        if (px < 0.09) {
            vec2 o5 = vec2(1.0) / vec2(0.79, 1.4);
            s += vec2(4.8, 3.8) * ((textureGrad(uDetail, (a - 0.3 * t) * o5 + 0.6, ex * o5, ey * o5).g - 0.48) * (1.0 - smoothstep(0.03, 0.09, px)));
        }
        slope += (uBlow.xy * s.x + vec2(-uBlow.y, uBlow.x) * s.y) * sqrt(max(rest, 0.0)) * gust;
    }
    fine = rest * (1.0 - 0.30 * chop - 0.55 * near) + 0.004 * uRain.x * smoothstep(0.004, 0.03, px);
    rough = sqrt(max(fine, 0.0));
    clean = exp(-(fine + held) / 0.0064);
    // (Rain: rings and crowns close by; farther out they only dull it.)
    if (uRain.x > 0.0 && px < 0.08) {
        vec3 g = rings(p + uWalk, uRain.x, uRain.y) * (1.0 - smoothstep(0.02, 0.08, px));
        slope += g.xy * 0.32;
        drop = g.z;
        ring = 1.0 - 0.7 * clamp(dot(g.xy, flat1), -1.0, 1.0);
    }
    m = normalize(vec3(-slope - flat1 * rough * (1.0 - smoothstep(0.0, 0.5, -e.z)), 1.0));

    // ---- foam: on what has broken, in front of a wave that falls, some metres behind it, and thinner for some seconds; on the crests the wind tears ---
    age = (b.w < 0.0 ? b.w + 1.0 : b.w) * T;
    if (way * sand > 0.0) {
        float fell = smoothstep(0.72, 1.05, steep * sizeOf(p, b.z)) * way, fell0 = b.w < 0.0 ? smoothstep(0.72, 1.05, steep * sizeOf(p, b.z - 1.0)) * way : fell;
        c = sand * max(fell * smoothstep(-0.075, -0.03, b.w) * step(b.w, 0.0), fell0 * (0.72 * exp(-age / clamp(4.4 / pow(max(d, 0.0) + 3.0, 0.3333333), 1.1, 3.0)) + min(0.12 + 0.30 * hs, 0.42) * exp(-age / 4.5)));
    }
    // A rock or a wall takes the wave whole: it slaps, and the foam stays about its foot.
    float foot = (1.0 - sand) * (1.0 - smoothstep(0.0, 3.0 + 5.0 * hs, abs(d))) * min(1.3 * hs, 1.0);
    if (foot > 0.0) c = max(c, foot * (0.30 + 0.70 * max(exp(-age / 1.8), smoothstep(-0.05, 0.0, b.w) * step(b.w, 0.0))));
    float W = 3.84e-6 * pow(max(U, 0.0), 3.41) * smoothstep(0.05, 0.4, H.y) * (1.0 - way);
    if (W > 0.0002) {
        float t = sqrt(max(-2.0 * log(max(10.0 * W, 1e-6)), 0.0)), tops = 0.0;
        // They ride on the crests of the larger waves, so it is the height that says where, not the slope, which the shortest make.
        // (Where the crest was a moment ago a streak is left.)
        if (px < 4.0) {
            float torn = 1.7 * (textureGrad(uDetail, (p + uWalk) / 6.1 + 0.6, gx / 6.1, gy / 6.1).g - 0.48);
            vec3 high = wind.xyz / sqrt(max(wind.w, 1e-6)) + torn, z = smoothstep(vec3(t), vec3(t + 1.0), high) * vec3(0.92, 0.55, 0.32);
            tops = max(z.x, max(z.y, z.z));
            z = smoothstep(vec3(t - 0.4), vec3(t + 0.8), high) * vec3(1.0, 0.8, 0.5);
            milky = max(z.x, max(z.y, z.z)) * (1.0 - smoothstep(0.6, 4.0, px));
        }
        c = max(c, mix(1.4 * W, tops, 1.0 - smoothstep(0.6, 4.0, px)));
    }
    }
#endif
    c = max(c * (1.0 - film), rim) * over;
#ifdef FILM
    if (max(c, uSnow * wet) > 0.01) { shadow = sunAt(vP, vec3(0.0, 0.0, 1.0)); round = roundAt(p); }
#endif

    // The net the foam hangs in is drawn along by the wave that passes. (Where there is none its textures are not read.)
    float white = 0.0;
    vec3 foam = vec3(0.0);
    if (c > 0.03) {
        vec2 lay = p + uWalk - out1 * 0.6 * min(hs, 1.0) * exp(-age / 1.6) * smoothstep(0.0, 8.0, d);
        float lumps = textureGrad(uDetail, lay / 4.7 + 0.2, gx / 4.7, gy / 4.7).g, patches = textureLod(uDetail, lay / 97.0, 1.0).g;
        vec2 fresh = lay;
        lay += 1.6 * vec2(lumps, patches);
        // (Out at sea a crest whitens a few metres of it: a finer net, never quite closed.)
        vec2 w = vec2(11.3, 6.1) * mix(0.40, 1.0, way);
        float net = 0.62 * textureGrad(uLace, lay / w.x, gx / w.x, gy / w.x).r + 0.38 * textureGrad(uLace, mat2(0.8, 0.6, -0.6, 0.8) * lay / w.y + 0.3, gx / w.y, gy / w.y).g;
        c = min(c * mix(clamp(0.2 + 3.4 * (patches - 0.27), 0.0, 1.5), 1.0, c * c) * (0.75 + 0.52 * lumps), mix(0.66, 1.0, way));
        white = mix(laced(c, net, clamp(1.5 * grain1, 0.06, 0.5)), c, smoothstep(0.35, 1.3, grain1)) * (0.62 + 0.38 * smoothstep(0.1, 0.7, c));
        white *= mix(0.15 + 0.85 * smoothstep(0.06, 0.55, c), 1.0, way);
        // (Between the threads there is none to light.)
        if (white > 0.004) {
        float crumbs = near > 0.0 ? 0.65 * textureGrad(uDetail, fresh.yx / 1.2, gx.yx / 1.2, gy.yx / 1.2).g + 0.30 * textureGrad(uLace, fresh / 1.3, gx / 1.3, gy / 1.3).g : 0.48;
        vec3 nf = normalize(vec3(-slope * 0.8 + ((vec2(lumps, net) - 0.45) * 0.6 + (crumbs - 0.45) * vec2(0.3, -0.2)) * near, 1.0));
        foam = (0.27 + 0.20 * lumps + 0.22 * mix(0.48, crumbs, near)) * (uKeyCol * max(dot(nf, uKeyDir), 0.0) * shadow * (1.0 - 0.42 * uNoon) * vec3(0.94, 1.0, 1.10) + mix(round, vec3(dot(round, vec3(0.3, 0.55, 0.15))), 0.4) * (1.35 + 0.25 * nf.z));
        }
    }
#ifndef FILM
    // ---- light (none of the water's under solid white) ---
    if (white >= 0.94) white = 1.0;
    else if (film < 1.0) {
    vec3 R = reflect(e, m), h1 = normalize(uKeyDir - e);
    R.xy += (fract(vec2(ign(gl_FragCoord.xy + 7.0), ign(gl_FragCoord.yx + 3.0)) + uSeed * vec2(1.0, 1.618)) - 0.5) * 1.5 * rough * (1.0 - film);
    R.z = abs(R.z) + 0.004;
    // (By day a rough sea looks up, over what stands behind it. By night every light there draws a long column: render/air.js.)
    float open = 1.0, far1 = uNightK > 0.0 ? 1.0 : smoothstep(0.1, 0.3, exp(-total / 0.0064));
    if (far1 > 0.0) open = mix(1.0, reach(vP + vec3(0.0, 0.0, 0.3), vec3(R.xy, 0.02 - e.z), 1.0 / (0.03 + 1.5 * sqrt(max(fine + held, 0.0))), 3.6), far1);
    float f = clamp(0.05 + 0.98 * pow(max(1.0 + min(dot(e, m), 0.0), 0.0), 5.0), 0.0, 1.0), glint = shadow > 0.0 ? sparks(vP, e, h1, vec3(-slope, max(fine, 0.45 * total)), px, uSeaT) : 0.0;
    vec3 sky = skyAt(uEast * R.x + uNorth * R.y + uUp * R.z, 0.8 + 2.4 * (1.0 - clean)) + min(uKeyGlint * shadow * glint, uKeyDisc);
    // Looking down one sees into it, over sand down to the ground; against the light a thin crest glows green.
    vec3 sun = uKeyCol * max(uKeyDir.z, 0.0) * shadow, day = round * 1.5 + sun * 0.5;
    float D = max(d, 0.0), deep = max(mix(1.4 + 0.12 * D, most / 0.78, S.w) + min(eta, 0.6), 0.03) * (1.0 + 1.0 / sqrt(max(1.0 - (1.0 - e.z * e.z) * 0.565, 0.1)));
    vec3 through = exp(-deep * uSeaCol.a * vec3(0.40, 0.085, 0.070)), ground = uSandCol * 0.55 * (sun + round);
    vec3 body = mix(uSeaCol.rgb * day, ground, through * sand);
    body += vec3(0.034, 0.064, 0.060) * day * sand * way * smoothstep(0.72, 1.05, 0.8 * steep) + vec3(0.050, 0.110, 0.105) * day * milky;      // (where they break the water is full of fine bubbles)
    float thin = smoothstep(0.10, 0.75, eta / max(hs, 0.15)) * max(dot(m.xy, -flat1), 0.0);
    body += vec3(0.010, 0.110, 0.085) * thin * (1.6 * round + uKeyCol * shadow * (0.12 + 0.9 * pow(max(dot(flat1, uKeyDir.xy), 0.0), 3.0)));
    col = mix(body * ring, sky * open + (1.0 - open) * uAmbient * mix(0.30, 0.05, clean), f);
    col += round * 0.24 * drop;                              // (the crowns of the drops)
    mirrorK = f * (1.0 - open) * max(clean, 0.4 + 0.4 * uNightK);
    }
#endif
    // The sky in what stands on the sand.
    float g = clamp(0.03 + 0.97 * pow(max(1.0 + e.z, 0.0), 5.0), 0.0, 1.0) * gloss;
    vec3 shine = film > 0.0 ? skyAt(uEast * e.x + uNorth * e.y + uUp * (abs(e.z) + 0.01), 1.4) : vec3(0.0);
    vec4 o = vec4(0.0);
#ifndef FILM
    col = mix(col, mix(soaked(uSandCol, 1.0, 0.46) * (uKeyCol * max(uKeyDir.z, 0.0) * shadow + round), shine, g), film * mix(1.0, 0.55 + 0.45 * smoothstep(-0.5, 1.0, -d), over));
    col = mix(col, foam, white);
    mirrorK *= 1.0 - white;
    // (Close by there is hardly any air before it: none is worked out where it would not change a shade.)
    if (r * (uMist.x + uMist.z) < 0.006 && uReveal >= 1.0 && uFogL.a + uNightK + uBlow.w <= 0.0) { float A = uCover * uEnter; o = vec4(col * A * uDisplay, uOpaque > 0.5 ? 1.0 - clamp(mirrorK, 0.0, 0.98) : A); }
    else o = finish(col, dW, e, r, mirrorK);
    if (uLaid > 0.5) { float a = smoothstep(-0.4, 0.4, mix(d, 1.0, sand)) * here.z; o = vec4(o.rgb * a, a); }
#endif
    // Higher up it is laid over the ground as that is drawn: it turns dark, and shines as long as water stands on it.
    float on = smoothstep(0.7, 1.7, -d) * sand;
    if (on > 0.0) {
        float a = here.z * uCover * smoothstep(0.0, 0.35, uReveal) * uEnter * exp(-(uMist.x + uMist.z) * r);
        g *= wet;
        vec4 lay = vec4(mix(shine * g, foam, white) * uDisplay, mix(1.0 - (1.0 - 0.52 * wet) * (1.0 - g), 1.0, white));
        // (No snow lies where the waves have been: soaked sand, as wide as they run.)
        if (uSnow * wet > 0.01) {
            lay = mix(lay, vec4(mix(mix(soaked(uSandCol, 1.0, 0.46) * (uKeyCol * max(uKeyDir.z, 0.0) * shadow + round), shine, g), foam, white) * uDisplay, 1.0), min(uSnow * 1.2, 1.0) * smoothstep(0.0, 0.35, wet));
        }
        o = mix(o, lay * a, on);
    }
    gl_FragColor = o;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
