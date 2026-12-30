/**
 * GLSL for what is smooth enough to mirror the street: the lacquer, glass, chrome and rubber of parked vehicles (geo/vehicles.js), a chunk of the town's two programs (town.glsl.js).
 * After FRAG_HEAD and SKIN_CHUNK's rough(). Materials by number: geo/town.js MAT, 18 on. Their parameter: three bits of dust, one for a metallic paint, three of a lot; vUv: metres along the thing and above the ground.
 */
export const SHELL_CHUNK = /* glsl */`
uniform vec3 uKeyDisc;     // the most any mirror throws back of the Sun
#if WALLS > 1
uniform sampler2D uWalls;  // the houses' colours from above
#endif
// What is seen from p toward R: the sky; before it the houses across the street; under the horizon the road, where the Sun lies on it or not. (sky: the light from all sides there.)
vec3 around(vec3 p, vec3 R, vec3 sky) {
    vec3 c = skyToward(normalize(vec3(R.xy, abs(R.z) + 0.02)));
#if WALLS > 0
    vec3 D = R / max(length(R.xy), 0.08);
    if (R.z < 0.85 && R.z > -0.12) {
        float t = 2.2, dt = 1.1, most = -1.0;
        vec3 o = p;
#if WALLS > 1
        for (int i = 0; i < 13 && most <= 0.0; i++) { o = p + vec3(D.xy, max(D.z, 0.0)) * t; most = max(most, (reliefAt(o.xy, 0.8 * dt).x - o.z) / t); dt *= 1.22; t += dt; }
#else
        for (int i = 0; i < 6 && most <= 0.0; i++) { o = p + vec3(D.xy, max(D.z, 0.0)) * t; most = max(most, (reliefAt(o.xy, dt).x - o.z) / t); dt *= 1.7; t += dt; }
#endif
        float before = smoothstep(-0.10, 0.02, most);      // (a soft edge: lacquer is no plate glass, and its skin is made of small flat pieces)
        if (before > 0.0) {
            vec3 wall = vec3(0.27, 0.25, 0.23), s = vec3(dot(o, uCastX) - uCastO.x, dot(o, uCastY) - uCastO.y, dot(o, uCastS)) / vec3(uCastE.yy, 6000.0);
#if WALLS > 1
            vec4 house = textureLod(uWalls, (o.xy + D.xy * 1.6) / uMapM.x + 0.5, 0.0);
            wall = mix(wall, plaster(house.rgb / clamp(2.0 * house.a, 0.4, 1.0)) * 0.62, smoothstep(0.2, 0.3, house.a * nearK(o.xy)));
#endif
            s.xy -= vec2(dot(D, uCastX), dot(D, uCastY)) * 0.7 / uCastE.y;
            float sun = max(-dot(D.xy, uKeyDir.xy), 0.0) * (max(abs(s.x), abs(s.y)) > 0.95 ? 1.0 : textureGrad(uCastMap, vec3(s.xy * 0.25 + vec2(0.75, 0.25), 0.5 - s.z), vec2(0.0), vec2(0.0)));
            vec2 g = vec2(dot(o.xy + uWalk, vec2(0.71)) / 2.9, (o.z - uEye.w) / 3.1), k = 1.0 - smoothstep(-0.08, 0.08, abs(fract(g) - 0.5) - vec2(0.18, 0.25));
            wall = wall * (sky * 1.2 + uKeyCol * sun) * (1.0 - 0.6 * k.x * k.y) + LAMP * uNightK * 0.5 * step(hash1(vec3(floor(g), 3.0)), 0.25) * k.x * k.y;
            c = mix(c, wall, before);
        }
    }
    if (R.z < 0.03) {
        float h = clamp(p.z - groundAt(p.xy), 0.03, 4.0), t = min(h / max(-R.z, 0.02), 50.0);
        vec3 q = vec3(p.xy + R.xy * t, p.z - h + 0.05), s = vec3(dot(q, uCastX) - uCastO.x, dot(q, uCastY) - uCastO.y, dot(q, uCastS)) / vec3(uCastE.xx, 6000.0);
        vec4 on = textureLod(uCoverN, q.xy / uMapM.x + 0.5, log2(max(t * 0.12 / uMapM.y, 1.0)));
        float sun = max(abs(s.x), abs(s.y)) > 0.95 ? 1.0 : textureGrad(uCastMap, vec3(s.xy * 0.25 + 0.25, 0.5 - s.z), vec2(0.0), vec2(0.0));
        // (Right beside it the ground lies in its own shade.)
        vec3 road = mix(mix(vec3(0.26, 0.245, 0.22), vec3(0.125, 0.130, 0.140), on.r - 0.8 * min(on.r, on.b)), vec3(0.09, 0.13, 0.045), on.g) * (1.0 - 0.45 * uWet) * (sky * (0.45 + 0.45 * smoothstep(0.0, 1.4, t)) + uKeyCol * max(uKeyDir.z, 0.0) * sun + LAMP * on.a * uNightK * 1.2);
        road = mix(road, vec3(0.62, 0.66, 0.72) * (sky + uKeyCol * max(uKeyDir.z, 0.0) * sun), uSnow);
        c = mix(road, c, smoothstep(-0.05, 0.03, R.z));
    }
#else
    c = mix(sky * 0.22, c, smoothstep(-0.12, 0.10, R.z));
#endif
    return c;
}
// How far the Sun stands in that mirror, and the haze of light round it: as sharp as the skin bends within a pixel, and the wider the fainter. (n: its normal, F: how much it mirrors)
vec3 glint(vec3 n, vec3 R, float key, float F) {
    vec3 a = dFdx(n), b = dFdy(n);
    float power = 1.0 / (1.0 / 2600.0 + 0.7 * (dot(a, a) + dot(b, b))), to = dot(R, uKeyDir);
    return key * (min(uKeyCol * F * power * 0.16 * pow(max(to, 0.0), power), uKeyDisc) + uKeyCol * F * 1.2 * pow(max(to, 0.0), 60.0));
}
#if WALLS > 1
// The street's lamps in it, by night.
uniform vec4 uStreak[LAMPS];
uniform int uStreaks;
vec3 lampsIn(vec3 p, vec3 R) {
    float sum = 0.0;
    for (int i = 0; i < uStreaks; i++) { vec3 v = uStreak[i].xyz - p; float d2 = max(dot(v, v), 1.0), to = max(dot(v * inversesqrt(max(d2, 1.0)), R), 0.0); sum += pow(max(to, 0.0), 1400.0) * 26.0 / (1.0 + 0.02 * d2) + 0.10 * pow(max(to, 0.0), 60.0) / (1.0 + 0.004 * d2); }
    return LAMP * sum * uNightK;
}
#endif
// Rain on it: beads that stand, and on what is steep the runs they leave. Returns the lean of the normal. (q: metres on it)
vec2 beads(vec2 q, float px, float steep) {
    float k = uWet * (1.0 - smoothstep(0.0015, 0.005, px));
    if (k <= 0.0) return vec2(0.0);
    vec2 lean = vec2(0.0);
    for (int i = 0; i < 2; i++) {
        vec2 g = q * (i == 0 ? 74.0 : 131.0) * vec2(1.0, mix(1.0, 0.72, steep)) + float(i) * 7.3, id = floor(g);
        float r = 0.16 + 0.26 * hash1(vec3(id, 3.0 + float(i)));
        vec2 d = fract(g) - 0.5 - (vec2(hash1(vec3(id, 5.0)), hash1(vec3(id, 9.0))) - 0.5) * (1.0 - 2.0 * r);
        lean += d / r * (1.0 - smoothstep(0.7, 1.0, length(d) / r)) * step(0.35, hash1(vec3(id, 1.0)));
    }
    return lean * 0.55 * k;
}
`;

/** In the town's solid program, before its light is added up: what the thing is of. `within`: one looks at its inside. */
export const SHELL_BASE = /* glsl */`
        float dusty = float(vMat.y & 7) / 7.0;
        base = plaster(vTone);
        if (within || mat == 23) { base = within ? vec3(0.030, 0.031, 0.033) : base * 0.62; sky *= 0.38; key *= 0.8; }
        else {
            // Dust and what the wheels throw up: low down, where nobody wipes; on what has stood for long all over, in runs.
            float low = 1.0 - smoothstep(0.12, 0.75, vUv.y), film = rough(vUv * vec2(3.0, 5.0) + par) * 0.6 + rough(vUv * vec2(31.0, 11.0)) * 0.4;
            dusty = mat == 20 ? 0.4 * dusty : clamp(dusty * (0.75 * low + 0.10) + max(dusty - 0.72, 0.0) * 2.2 * (0.35 + 0.65 * max(n.z, 0.0)), 0.0, 1.0) * smoothstep(0.15, 0.75, film + 0.25) * (mat == 19 ? 0.5 : 1.0);      // (rubber stays dark)
            if (mat == 18) base = tinge(base, 0.6) * 0.74 * ((vMat.y & 8) != 0 ? 0.62 + 0.52 * pow(max(-dot(n, e), 0.0), 1.6) : 1.0);
            else if (mat == 20) base *= 0.30;
            else if (mat == 21) base = vec3(0.012, 0.015, 0.016);
            else if (mat == 22) base *= 0.45 + 0.55 * smoothstep(0.25, 0.6, abs(fract(vUv.x * 41.0 + vUv.y * 17.0) - 0.5) * 2.0) * (1.0 - smoothstep(0.004, 0.02, px)) + 0.3 * smoothstep(0.004, 0.02, px);
            else base *= 0.85 + 0.3 * film;
            base = mix(base, vec3(0.200, 0.180, 0.150), dusty * 0.72 * (1.0 - 0.5 * uWet));
            shine = (mat == 18 ? 0.050 : mat == 20 ? 0.60 : mat == 19 ? 0.018 : 0.055) * (1.0 - 0.75 * dusty) * (1.0 + 0.5 * uWet);
            vec2 b = beads(abs(n.z) > 0.6 ? vP.xy + uWalk : vUv, px, 1.0 - abs(n.z));
            tilt = b;
        }`;
/** … and after it: the mirror over it. */
export const SHELL_COAT = /* glsl */`
        vec3 R = reflect(e, nb);
        float bare = 1.0 - max(uSnow, uFrost.x) * smoothstep(0.35, 0.75, n.z), f = pow(max(1.0 + dot(e, nb), 0.0), 5.0), F = (shine + (1.0 - shine) * f * (mat == 19 ? 0.16 : 0.85)) * bare * (1.0 - 0.6 * uFrost.x);
        vec3 seen = around(vP, R, sky), sun = glint(nb, R, key, F) * (mat == 19 ? 0.15 : 1.0);
        if (mat == 20) seen *= mix(vec3(1.0), clamp(plaster(vTone) * 1.5, 0.0, 1.0), 0.7);
#if WALLS > 1
        if (uNightK > 0.0) seen += lampsIn(vP, R);
#endif
        c = mix(c, seen, F) + sun;
        sunny += sun;`;

/** A pane before a dark inside, laid over what is behind it (FINE.glass): what it mirrors, its tint, its dust. The tone says how clear it is. */
export const PANE_FRAG = /* glsl */`
        vec3 n = normalize(vUv);
        if (dot(n, e) > 0.0) n = -n;
        vec3 R = reflect(e, n), sky = indirect(vP, n), tint = plaster(vTone);
        float key = sunAt(vP, n), clear = smoothstep(0.1, 0.5, tint.g), dusty = float(vMat.y & 7) / 7.0, f = pow(max(1.0 + dot(e, n), 0.0), 5.0), F = 0.05 + 0.95 * f;
        dusty *= dusty * (0.45 + 0.55 * rough((vP.xy + uWalk) * 9.0 + vP.z * 23.0));
        float lies = max(uSnow, uFrost.x) * smoothstep(0.30, 0.55, n.z), veil = max(0.40 * dusty, max(0.92 * lies, 0.65 * max(uHoar.x, 0.6 * uFrost.x) * smoothstep(0.1, 0.5, n.z + 0.4 * rough((vP.xy + uWalk) * 31.0))));
        vec3 seen = around(vP, R, sky) + glint(n, R, key, F);
#if WALLS > 1
        if (uNightK > 0.0) seen += lampsIn(vP, R);
#endif
        float shut = mix(0.34, 0.04, clear);
        vec3 light = sky + uKeyCol * max(dot(n, uKeyDir), 0.0) * key, c = mix(vec3(0.010, 0.014, 0.013) * sky * shut, light * mix(vec3(0.20, 0.185, 0.16), vec3(0.62, 0.67, 0.74), step(0.01, lies + uHoar.x)), veil);
        a = 1.0 - (1.0 - F) * (1.0 - max(shut, veil));
        c = (c * (1.0 - F) + seen * F * (1.0 - veil)) / max(a, 0.02);
        vec4 o = finish(c, dW, e, r, 0.0);
        gl_FragColor = vec4(o.rgb * a, (uOpaque > 0.5 ? 1.0 : o.a) * a);`;
