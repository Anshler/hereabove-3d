/**
 * GLSL for the Earth as a true disc in another world's sky (render/world-earth.js): the app's own maps of day, night and clouds on a ball lit by the Sun, its
 * air a thin blue edge. From the Moon it is two degrees wide; from the planets the telescope shows it.
 */
import { INFINITY_VERT_CHUNK } from './sky.glsl.js';
import { COMMON, SURFACE_FRAG, FINITE_CHUNK } from './common.glsl.js';

export const HOME_VERT = /* glsl */`
uniform vec3 uDir;            // toward it
uniform vec3 uSide;           // across it, and up (the picture's)
uniform vec3 uTop;
uniform float uWide;          // its half width (tangent)
varying vec2 vAt;             // in its radii
${INFINITY_VERT_CHUNK}
void main() {
    vAt = position.xy * 1.12;
    gl_Position = infinityClip(normalize(uDir + (uSide * vAt.x + uTop * vAt.y) * uWide));
}
`;

export const HOME_FRAG = /* glsl */`
varying vec2 vAt;
uniform vec3 uDir;
uniform vec3 uSide;
uniform vec3 uTop;
uniform vec3 uPole;
uniform vec3 uPrime;
uniform vec3 uLight;
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uClouds;
uniform vec2 uHas;            // night, clouds
uniform float uEdge;          // a pixel, in its radii
uniform float uGain;
uniform float uLamps;
uniform vec3 uThrough;        // what the air over the viewer lets by
uniform float uSolid;         // 0: the lit air before it outshines its dark side: it only adds to the sky
uniform float uFade;
${COMMON}${SURFACE_FRAG}${FINITE_CHUNK}
void main() {
    float b = length(vAt);
    vec3 o = uSide * vAt.x + uTop * vAt.y, n = normalize(b < 1.0 ? o - uDir * sqrt(max(1.0 - b * b, 0.0)) : o);
    float l = dot(n, uLight), v = b < 1.0 ? sqrt(max(1.0 - b * b, 0.0)) : 0.0;
    vec2 uv = seamlessUv(vec2(atan(dot(n, cross(uPole, uPrime)), dot(n, uPrime)) / (2.0 * PI) + 0.5, asin(clamp(dot(n, uPole), -1.0, 1.0)) / PI + 0.5));
    vec3 ground = texture2D(uDay, uv).rgb;
    float cloud = uHas.y > 0.0 ? smoothstep(0.06, 0.92, texture2D(uClouds, uv).b) : 0.0, sea = smoothstep(0.0, 0.05, ground.b - ground.r);
    // Seen through its whole air: blue lies over the seas, white over all the clouds, and toward the night it turns to a dim red.
    vec3 c = mix(ground * 1.05, vec3(0.010, 0.028, 0.065), sea * 0.55);
    float day = smoothstep(-0.05, 0.22, l), lit = max(l, 0.0);
    vec3 dusk = mix(vec3(1.0, 0.56, 0.32), vec3(1.0), smoothstep(0.0, 0.30, l));
    vec3 h = normalize(uLight - uDir);
    float glint = sea * (1.0 - cloud) * pow(max(dot(n, h), 0.0), 90.0) * 0.55;
    c = mix(c, vec3(0.86), cloud * 0.94) * dusk * (0.04 + 0.96 * lit) * day + vec3(1.0, 0.94, 0.82) * glint * day;
    // (The air itself: thicker to look through the nearer the edge, and lit as far as the Sun reaches it.)
    float way = min(0.055 / max(v, 0.06), 0.8), air = smoothstep(-0.14, 0.30, l);
    c += vec3(0.20, 0.42, 0.95) * way * air * (0.35 + 0.65 * lit);
    if (uHas.x > 0.0) c += texture2D(uNight, uv).rgb * vec3(1.0, 0.80, 0.52) * (uLamps * (1.0 - smoothstep(-0.16, -0.02, l)) * (1.0 - 0.8 * cloud));
    float disc = 1.0 - smoothstep(1.0 - 0.5 * uEdge, 1.0 + 0.5 * uEdge, b);
    vec3 rim = vec3(0.22, 0.48, 1.0) * (exp(-max(b - 1.0, 0.0) / max(0.006, 0.45 * uEdge)) * air * 0.55 * (1.0 - disc));
    gl_FragColor = vec4(pcFinite((c * disc + rim) * uGain * uThrough * uFade), disc * uSolid * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** Home as the morning or evening star of a world with a bright dusk: a point with a little light about it, in pixels. */
export const SPARK_VERT = /* glsl */`
uniform vec3 uDir;
uniform vec2 uSpan;           // its half width in the picture
varying vec2 vAt;
${INFINITY_VERT_CHUNK}
void main() {
    vec4 c = infinityClip(uDir);
    vAt = position.xy;
    gl_Position = c.w > 0.0 ? vec4(c.xy + position.xy * uSpan * c.w, c.z, c.w) : vec4(0.0, 0.0, 2.0, 1.0);
}
`;
export const SPARK_FRAG = /* glsl */`
varying vec2 vAt;
uniform vec3 uSpark;
${FINITE_CHUNK}
void main() {
    float r = length(vAt), c = exp(-r * r * 90.0) * 1.6 + 0.16 * exp(-r * 6.0) * (1.0 - smoothstep(0.7, 1.0, r));
    gl_FragColor = vec4(pcFinite(uSpark * c), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** The dazzle round the Sun where there is no air to make one: a lens' or an eye's own, and the fine rays of its aperture. */
export const GLARE_VERT = /* glsl */`
uniform vec3 uDir;
varying vec2 vAt;             // radians from the Sun
void main() {
    vec4 c = projectionMatrix * vec4(mat3(viewMatrix) * uDir, 1.0);
    const float WIDE = 0.62;
    vAt = position.xy * WIDE;
    gl_Position = c.w > 0.02 ? vec4(c.xy + position.xy * WIDE * vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * c.w, 0.0, c.w) : vec4(0.0, 0.0, 2.0, 1.0);
}
`;
export const GLARE_FRAG = /* glsl */`
varying vec2 vAt;
uniform vec3 uGlare;
uniform float uSize;
${FINITE_CHUNK}
void main() {
    float r = length(vAt) / uSize, a = atan(vAt.y, vAt.x + 1e-6);
    float edge = 1.0 - smoothstep(0.30, 0.60, length(vAt));
    float halo = 0.00030 / (r * r + 0.00030) * 0.75 + 0.0065 / (r + 0.022) * 0.34 - 0.0052;
    float ray = pow(abs(cos(a * 3.0 + 0.35)), 420.0) + 0.45 * pow(abs(cos(a * 3.0 + 0.95)), 700.0);
    halo = max(halo, 0.0) * edge + ray * 0.011 / (r + 0.014) * exp(-r * 9.0) * edge;
    gl_FragColor = vec4(pcFinite(uGlare * halo), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
