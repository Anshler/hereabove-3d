/**
 * GLSL of a planet seen from a few radii away (render/near-world.js): a ray from the camera for every pixel of a quad that stands in
 * the sky at the planet, so the globe, its air and its rings have their true perspective. Loaded only beside another world.
 *
 * Everything is in the planet's frame: its centre at the origin, its equatorial radius 1, +z away from the camera, which stands at
 * (0, 0, −uDist). Oblate globes are spheres stretched along their pole (`st`).
 *
 * What is physical: the globe's outline, its phase and its rotation; where the rings are, how dense they are and how light passes
 * through or off them (single scattering, the globe's shadow across them); that the rim burns where the Sun hides behind it, because air
 * scatters forward, and is red below and pale above, because the lower light has crossed more air; that it dies away along the
 * limb as the Sun sinks below the horizon of the air there. What is tuned by eye: the air's height (drawn some four times too tall, or it
 * were half a pixel), its strength and colours, the faint light on the night side.
 */
import { FINITE_CHUNK } from './common.glsl.js';
import { PLANET_CHUNK } from './planets.glsl.js';

/**
 * The quad: uRight, uUp, uAhead are the planet's frame in the scene, uExt the tangent of its half-width. At infinity, before the sky.
 * uWide: the whole picture instead, for who comes by so close that the globe or its rings stand all round (vD: the ray, in the planet's frame).
 */
export const NEAR_VERT = /* glsl */`
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uAhead;
uniform float uExt;
uniform float uWide;
varying vec3 vD;
void main() {
    if (uWide > 0.5) {
        vec3 ray = vec3((position.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (position.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0) * mat3(viewMatrix);
        vD = vec3(dot(ray, uRight), dot(ray, uUp), dot(ray, uAhead));
        gl_Position = vec4(position.xy, 0.99999, 1.0);
        return;
    }
    vD = vec3(position.xy * uExt, 1.0);
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * (uAhead + uRight * vD.x + uUp * vD.y), 1.0);
    gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
}
`;

export const NEAR_FRAG = /* glsl */`
uniform float uDist;
uniform float uPx;          // one device pixel, as a tangent
uniform float uKind;
uniform float uStretch;     // 1 / (1 - flattening)
uniform vec3 uPole;
uniform vec3 uPrime;
uniform vec3 uLight;        // toward the Sun
uniform float uSunR;        // the Sun's angular radius
uniform sampler2D uMap;
uniform float uMapK;        // 0: the schematic belts, 1: the map
uniform float uLonOff;
uniform vec3 uTint;
uniform float uSat;
uniform float uGain;        // sunlight on the day side
uniform vec3 uNight;        // the light on the night side, and where it comes from
uniform vec3 uFill;
uniform float uTerm;        // how soft the terminator is (twilight)
uniform float uH;           // the air's scale height, 0: none
uniform vec3 uTau;          // its optical depth along the limb
uniform vec3 uAir;          // the colour of its scattered light
uniform vec3 uAirFar;       // ... away from the Sun
uniform float uRim;
uniform float uCorona;
uniform vec3 uBurst;        // the limb's point nearest the hidden Sun (xy), and how much light spills over there (z)
uniform vec3 uSpill;
uniform sampler2D uRings;   // (normal optical depth, glow of its dust) along the radius
uniform vec3 uRingSpan;     // inner radius, outer radius, samples
uniform vec3 uRingPole;     // the pole, but never so edge-on that the rings slip between two pixels
uniform vec3 uRingCol;
uniform vec3 uDustCol;
uniform vec2 uRingGain;     // (the main rings, the dust)
uniform float uShine;       // ring light on the night side
uniform float uFade;
uniform float uDither;
varying vec3 vD;
${FINITE_CHUNK}
${PLANET_CHUNK}
const float NPI = 3.14159265358979;

vec3 st(vec3 v) { return v + (uStretch - 1.0) * dot(v, uPole) * uPole; }

// Light scattered toward us by small particles, by the angle from the Sun (radians): a narrow lobe, a wide one, and a little all round.
float forward(float a) { return 7.0 * exp(-a / 0.045) + 2.2 * exp(-a / 0.16) + 0.22 + 0.10 * cos(a) * cos(a); }

// The rings at a point of their plane. tr: how much light of what lies behind comes through; returns what they shine with.
vec3 ringLight(vec3 q, float r, float fw, vec3 d, float a, out float tr) {
    float x = (r - uRingSpan.x) / (uRingSpan.y - uRingSpan.x);
    tr = 1.0;
    if (x <= 0.0 || x >= 1.0) return vec3(0.0);
    float lod = log2(max(fw / (uRingSpan.y - uRingSpan.x) * uRingSpan.z, 1.0));
    vec2 ring = textureLod(uRings, vec2(x, 0.5), lod).rg;
    float cv = -dot(d, uRingPole), cl = dot(uLight, uPole);
    float muV = max(abs(cv), 0.012), muL = max(abs(cl), 0.012);
    float a0 = ring.r / muL, b0 = ring.r / muV;
    tr = exp(-min(b0, 40.0));
    // In the globe's shadow?
    vec3 o = st(q), l = st(uLight);
    float ll = dot(l, l), B = dot(o, l), lit = 1.0;
    if (B < 0.0) {
        float miss = sqrt(max(dot(o, o) - B * B / ll, 0.0));
        float w = 0.010 - B * uSunR + 0.7 * fw;
        lit = smoothstep(1.0 - 0.3 * w, 1.0 + 1.7 * w, miss);
    }
    // Single scattering by a layer: off its sunny face, or through it.
    float through;
    if (cv * cl > 0.0) through = b0 / max(a0 + b0, 1e-5) * (1.0 - exp(-min(a0 + b0, 40.0))) * 0.62;
    else {
        float dab = b0 - a0;
        through = b0 * (abs(dab) < 1e-3 ? exp(-min(a0, 40.0)) : (exp(-min(a0, 40.0)) - exp(-min(b0, 40.0))) / dab);
        through = through * (0.42 + 1.5 * exp(-a / 0.10)) + 0.016 * (1.0 - tr);
    }
    // Ice is pale where the rings are thin, tan where they are thick.
    vec3 tone = mix(vec3(0.98, 0.95, 0.90), vec3(1.0, 0.80, 0.56), smoothstep(0.08, 1.2, ring.r));
    float dust = ring.g * (1.25 * exp(-a / 0.07) + 0.55 * exp(-a / 0.28) + 0.05) * min(0.30 / muV, 3.0);
    // (Light that grazed the globe on its way is the colour of its dusk.)
    vec3 graze = mix(vec3(1.0, 0.62, 0.34), vec3(1.0), smoothstep(0.1, 0.9, lit));
    return uRingCol * tone * through * uRingGain.x * (lit * graze + 0.006) + uDustCol * dust * uRingGain.y * lit;
}

void main() {
    vec3 d = normalize(vD);
    vec3 O = vec3(0.0, 0.0, -uDist);
    vec3 o = st(O), e = st(d);
    float ee = dot(e, e), b = dot(o, e);
    vec3 cr = cross(o, e);
    // The ray's least distance from the centre, 1 on the limb (the camera's own where it looks away).
    float miss = b < 0.0 ? sqrt(dot(cr, cr) / ee) : length(o);
    float h = miss - 1.0, dz = max(d.z, 0.15);
    float aa = uPx * uDist * dz * dz * dz;       // a pixel, in radii at the limb
    float a = 2.0 * asin(clamp(0.5 * length(d - uLight), 0.0, 1.0));       // the ray's angle from the Sun
    float globe = clamp(0.5 - h / aa, 0.0, 1.0);
    float tHit = (-b - sqrt(max(b * b - ee * (dot(o, o) - 1.0), 0.0))) / ee;

    // --- the globe
    vec3 col = vec3(0.0);
    vec3 P = O + d * tHit, q = normalize(st(P));
    vec3 n = normalize(st(st(P)));
    float mu = clamp(-dot(n, d), 0.0, 1.0), mu0 = dot(n, uLight);
    vec3 east = cross(uPole, uPrime);
    vec3 nb = vec3(dot(q, uPrime), dot(q, east), dot(q, uPole));
    float lat = degrees(asin(clamp(nb.z, -1.0, 1.0)));
    float lon = degrees(atan(nb.y, nb.x + 1e-7));
    vec2 uv = vec2((lon + uLonOff) / 360.0 + 0.5, lat / 180.0 + 0.5);
    vec2 gx = dFdx(uv), gy = dFdy(uv);           // (taken out here: no derivative within a branch)
    gx.x -= floor(gx.x + 0.5); gy.x -= floor(gy.x + 0.5);
    if (globe > 0.0) {
        vec3 alb = vec3(0.0);
        if (uMapK < 1.0) alb = plAlbedo(uKind, nb, lat, lon);
        if (uMapK > 0.0) {
            vec3 m = textureGrad(uMap, uv, clamp(gx, -0.05, 0.05), clamp(gy, -0.05, 0.05)).rgb;
            alb = mix(alb, m, uMapK);
        }
        alb = max(mix(vec3(dot(alb, vec3(0.2126, 0.7152, 0.0722))), alb, uSat), vec3(0.0)) * uTint;
        // Day: rock scatters by Lommel and Seeliger, clouds darken toward the limb; the terminator is as soft as the air is deep.
        float day = smoothstep(-uTerm, uTerm, mu0);
        float m0 = max(mu0 + 0.35 * uTerm, 0.0);
        float lit = uH > 0.0 ? pow(max(m0, 1e-4), 0.85) * pow(max(mu, 0.02), 0.25) : 1.6 * m0 / (m0 + mu + 0.02);
        // The rings' shadow on the day side.
        float cl = dot(uLight, uPole);
        if (uRingGain.x > 0.0 && abs(cl) > 1e-4) {
            float s = -dot(P, uPole) / cl;
            if (s > 0.0) {
                float x = (length(P + s * uLight) - uRingSpan.x) / (uRingSpan.y - uRingSpan.x);
                if (x > 0.0 && x < 1.0) lit *= exp(-min(textureLod(uRings, vec2(x, 0.5), 2.0).r / max(abs(cl), 0.05), 30.0));
            }
        }
        // Night: starlight, and by Saturn the light of the rings: full from their sunny side, warm and dim through them, none at the equator, whose
        // sky they cross edge-on, nor where the globe's own shadow lies across them.
        float s = dot(n, uPole);
        float shine = uShine * smoothstep(0.02, 0.35, abs(s)) * (1.0 - 0.75 * s * s) * (s * cl > 0.0 ? 1.0 : 0.38);
        vec3 side = uLight - cl * uPole, flatN = n - s * uPole;
        float away = clamp(dot(flatN, side) / max(length(flatN) * length(side), 1e-4), -1.0, 1.0);
        shine *= 0.30 + 0.70 * smoothstep(-1.0, 0.1, away);
        // (And by the rim a last dusk reaches a little way round.)
        vec3 dusk = uAir * (uH > 0.0 ? 0.06 * exp(min(mu0, 0.0) / (1.4 * uTerm)) : 0.0);
        // Starlight and dusk together fall a little from where the Sun went down: a ball, not a hole.
        float soft = 0.22 + 0.78 * smoothstep(-0.9, 1.0, dot(n, uFill));
        vec3 night = uNight * (0.45 + 0.55 * mu) * soft + dusk + vec3(1.0, 0.78, 0.50) * shine * (0.45 + 0.55 * mu);
        // (In so little light the eye, and the film, see little colour.)
        vec3 pale = mix(vec3(dot(alb, vec3(0.2126, 0.7152, 0.0722))), alb, 0.55);
        col = alb * uGain * lit * day + pale * night;
    }

    // --- its air: what it takes away (veil) and the sunlight it scatters to us (glow)
    vec3 glow = vec3(0.0);
    float veil = 0.0;
    if (uH > 0.0) {
        float H = sqrt(max(uH * uH + 0.20 * aa * aa, 1e-12)), hc = max(h, 0.0);
        float ch = sqrt(max(NPI / (2.0 * H), 1.0));
        // The share of the whole grazing path that lies before the globe, or all of it beyond the limb.
        float path = mix(exp(-hc / H), 0.5 / ((ch - 1.0) * mu + 1.0) * 2.0, globe);
        vec3 nT = globe > 0.5 ? n : normalize(st(st(O - d * (min(b, 0.0) / ee))));
        float ms = dot(nT, uLight);
        // How deep the sunlight that lights this air has dipped on its way there.
        float dip = ms < 0.0 ? hc - (1.0 + hc) * (1.0 - sqrt(max(1.0 - ms * ms, 0.0))) : hc;
        float way = ms < 0.0 ? 1.0 - 0.5 / (1.0 + ch * -ms) : 0.5 / (1.0 + (ch - 1.0) * ms);
        vec3 tauS = uTau * way * exp(clamp(-dip / H, -30.0, 12.0));
        vec3 tauV = uTau * path;
        // (Against the Sun the light goes the same way as the look, all through the air: the brightest layer is where one sees just through.)
        vec3 come = exp(-min(tauS + 0.4 * tauV * smoothstep(0.75, 0.97, dot(d, uLight)), vec3(60.0)));
        vec3 air = (1.0 - exp(-tauV)) * come;
        // A thin high haze, three times as tall: it catches the Sun round more of the limb.
        float H3 = 3.2 * H, d3 = exp(-hc / H3) * (globe > 0.5 ? path : 1.0);
        air += 0.030 * d3 * exp(-min(0.05 * uTau * exp(clamp(-dip / H3, -30.0, 9.0)), vec3(60.0)));
        glow = air * mix(uAirFar, uAir, exp(-a / 0.5)) * forward(a) * uRim;
        veil = 1.0 - exp(-0.3 * dot(tauV, vec3(0.3333)));
        veil *= 1.0 - globe;
        glow += uNight * uAirFar * veil * 0.25;
    }

    // --- the rings
    vec3 ringCol = vec3(0.0);
    float ringTr = 1.0;
    float dp = dot(d, uRingPole);
    float tR = -dot(O, uRingPole) / (abs(dp) > 1e-6 ? dp : 1e-6);
    vec3 qr = O + d * tR;
    float r = length(qr);
    float fw = length(vec2(dFdx(r), dFdy(r)));
    if (uRingSpan.y > 0.0 && tR > 0.0) {
        ringCol = ringLight(qr, r, clamp(fw, 1e-6, 0.5), d, a, ringTr);
        // Behind the globe: only where a pixel of the limb shows both.
        if (tR > tHit) { ringCol *= 1.0 - globe; ringTr = mix(ringTr, 1.0, globe); }
    }

    // --- together, back to front: corona, (rings,) globe and air, (rings)
    float cover = globe + (1.0 - globe) * veil;
    vec3 sky = vec3(1.0, 0.95, 0.88) * uCorona * pow(max(a / uSunR, 1.0), -2.4) * (1.0 - smoothstep(0.2, 0.55, a));
    vec3 c = sky * (1.0 - cover) + col * globe + glow;
    float al = cover;
    c = c * ringTr + ringCol;
    al = 1.0 - (1.0 - al) * ringTr;

    // The dazzle of the Sun's last light over the edge.
    float bd = d.z > 0.0 ? length(d.xy - uBurst.xy * d.z) : 1.0;
    c += uSpill * uBurst.z * (exp(-bd / 0.006) + 0.16 * exp(-bd / 0.03));

    c = c * uFade;
    al *= uFade;
    c += uDither * (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * step(1e-5, al + c.r);
    gl_FragColor = vec4(pcFinite(max(c, vec3(0.0))), clamp(al, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** A moon of the planet: a small lit ball, its night side hiding the stars once it is more than a point. */
export const NEAR_MOON_VERT = /* glsl */`
uniform vec3 uDir;
uniform vec3 uMoonRight;
uniform vec3 uMoonUp;
uniform float uTan;
varying vec2 vUv;
void main() {
    vUv = position.xy;
    vec3 d = uDir + (uMoonRight * position.x + uMoonUp * position.y) * uTan;
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * d, 1.0);
    gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
}
`;

export const NEAR_MOON_FRAG = /* glsl */`
uniform vec3 uMoonLight;     // toward the Sun, in the quad's frame (+z toward us)
uniform vec3 uMoonCol;
uniform float uEdge;         // one pixel, in radii of the quad
uniform float uBall;         // the ball's radius in the quad (a point is drawn wider than it is, and as much fainter)
uniform float uSolid;
uniform float uFade;
varying vec2 vUv;
${FINITE_CHUNK}
void main() {
    float r = length(vUv);
    float cover = clamp((uBall - r) / max(uEdge, 1e-4) + 0.5, 0.0, 1.0);
    vec2 u = vUv / max(uBall, 1e-3);
    vec3 n = vec3(u, sqrt(max(1.0 - dot(u, u), 0.0)));
    float lam = max(dot(n, uMoonLight), 0.0);
    lam = pow(max(lam, 1e-4), 0.7);
    vec3 c = uMoonCol * (lam + 0.006) * cover;
    gl_FragColor = vec4(pcFinite(c * uFade), cover * uSolid * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
