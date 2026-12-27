/**
 * Lean programs for the moment (render/scenery.js). The surroundings' shaders know every weather and every hour, each behind a uniform that is neutral
 * outside of it. What a pixel does not run still costs it: Direct3D and the driver keep room for all of it in their registers and fall back to
 * slower code (on an integrated GPU a dry noon paid 3 of 18 ms for rain, snow, fog and lamps). So once the place stands and the light has been of the same
 * kind for a while, every material gets a twin in which what is neutral now is a constant, and the compiler leaves it out. The picture is the same: a single
 * pixel may round by one step of 255. Anything that is no longer neutral puts the full program back in the same frame; a twin that knows more than it needs still serves.
 *
 * The twins are linked beside the drawing (KHR_parallel_shader_compile, else there are none) and drawn once each while the camera rests, or one by one
 * while it never does, like everything that comes later here (scenery.js `tide`).
 * @module render/lean
 */
import * as THREE from 'three';

/** What stands: true of every twin. (uBeams: the low tier has no air pass.) */
const STANDS = { uReveal: 1, uEnter: 1, uCover: 1, uOpaque: 1, uProbe: 1 };
/**
 * The kinds of weather and hour: is it neutral now (u: the uniforms, far: a height (m) no land here comes near), and what the shaders then may take for granted. A name with
 * a dot is one number of a vector whose others go on.
 */
export const KINDS = [
    { id: 'wet', off: (u) => !(u.uWet.value > 0 || u.uPool.value > 0 || u.uRain.value.x > 0), is: { uWet: 0, uPool: 0, uStreaks: 0, 'uRain.x': 0 } },
    { id: 'winter', off: (u, far) => { const f = u.uFrost.value, h = u.uHoar.value; return !(u.uSnow.value > 0 || f.x > 0 || f.y > 0 || f.z > 0 || h.x > 0 || h.z > 0 || u.uBlow.value.w > 0) && h.y > far; }, is: { uSnow: 0, 'uFrost.x': 0, 'uFrost.y': 0, 'uFrost.z': 0, 'uHoar.x': 0, 'uHoar.y': 1e5, 'uHoar.z': 0, 'uBlow.w': 0 } },
    { id: 'fog', off: (u) => !(u.uFogL.value.w > 0), is: { 'uFogL.a': 0 } },
    { id: 'flash', off: (u, far, flash) => !flash, is: { uFlash: 'vec4(0.0, 0.0, 0.0, 1.0)' } },
    { id: 'night', off: (u) => !(u.uNightK.value > 0 || u.uSgDome.value > 0), is: { uNightK: 0, uSgDome: 0 } },
    { id: 'noon', off: (u) => !(u.uNoon.value > 0), is: { uNoon: 0 } },
    { id: 'gold', off: (u) => !(u.uGold.value.x > 0), is: { 'uGold.x': 0 } },
    { id: 'over', off: (u) => !(u.uOver.value > 0), is: { uOver: 0 } },
];
/** The light stays of one kind this long (s) before twins are made for it; so many sets of them are kept. */
const STEADY_S = 1.5, KEPT = 5;

const text = (v, type) => (typeof v === 'string' ? v : type === 'int' ? String(v) : Number.isInteger(v) ? `${v}.0` : String(v));
/** The shader with these uniforms as constants. */
export function leanOf(src, is) {
    for (const [k, v] of Object.entries(is)) {
        src = k.includes('.') ? src.replace(new RegExp(`\\b${k.replace('.', '\\.')}\\b`, 'g'), text(v))
            : src.replace(new RegExp(`uniform (float|int|vec[234]) ${k};`, 'g'), (_, type) => `const ${type} ${k} = ${text(v, type)};`);
    }
    return src;
}

/**
 * @param {object} rc RenderContext
 * @param {Record<string, {value:any}>} uniforms the scenery's own
 * @param {{materials:() => THREE.ShaderMaterial[], standIns:THREE.Group, later:(draw:THREE.Object3D, wanted:() => boolean, done:() => void) => void}} o the full materials; where rc.compile() finds
 *   a program's stand-in; draws one of them once, when the camera rests or has moved for long
 */
export function createLean(rc, uniforms, { materials, standIns, later }) {
    /** @type {{key:number, ready:boolean, used:number, twins:Map<THREE.Material, THREE.Material>}[]} by the kinds they leave out, a bit each */
    let sets = [], shown = null, wish = -1, since = 0, uses = 0, gen = 0;
    const none = new THREE.BufferGeometry();

    function twinOf(m, is) {
        const t = new THREE.ShaderMaterial();
        THREE.Material.prototype.copy.call(t, m);
        return Object.assign(t, { name: `${m.name}.lean`, uniforms: m.uniforms, defines: { ...m.defines }, vertexShader: m.vertexShader, fragmentShader: leanOf(m.fragmentShader, is) });
    }
    function drop(s) { for (const t of s.twins.values()) t.dispose(); }

    function make(key) {
        const is = { ...STANDS, uBeams: uniforms.uBeams.value };
        KINDS.forEach((k, i) => { if (key >> i & 1) Object.assign(is, k.is); });
        const set = { key, ready: false, used: ++uses, twins: new Map(materials().map((m) => [m, twinOf(m, is)])) }, mine = gen;
        if (sets.length >= KEPT) {
            const old = sets.filter((s) => s !== shown).sort((a, b) => a.used - b.used)[0];
            sets.splice(sets.indexOf(old), 1);
            drop(old);
        }
        sets.push(set);
        // One after the other: a driver that has seven programs to finish at once holds the picture still for half a second.
        const wanted = () => mine === gen && sets.includes(set), left = [...set.twins.values()].map((t) => new THREE.Mesh(none, t));
        const next = () => {
            const o = left.shift();
            if (!wanted()) return;
            if (!o) { set.ready = true; return; }
            standIns.add(o);
            Promise.resolve(rc.compile?.({ paced: true, quiet: true })).catch(() => {}).then(() => {
                standIns.remove(o);
                if (wanted()) later(o, wanted, next);
            });
        };
        next();
    }

    return {
        /**
         * Which programs to draw with now.
         * @param {boolean} stands the place is all there and nothing of it moves in
         * @param {number} far a height (m) no land here comes near @param {boolean} flash lightning may strike
         * @param {number} s the loop's clock
         * @returns {Map<THREE.Material, THREE.Material>|null} a twin for each material, or null: the full ones
         */
        pick(stands, far, flash, s) {
            shown = null;
            if (!stands || !rc.renderer?.extensions?.has?.('KHR_parallel_shader_compile')) { wish = -1; return null; }
            let key = 0;
            for (let i = 0; i < KINDS.length; i++) if (KINDS[i].off(uniforms, far, flash)) key |= 1 << i;
            // (The leanest of those that leave out nothing that is there.)
            let best = null, here = false;
            for (const t of sets) {
                here ||= t.key === key;
                if (t.ready && (t.key & ~key) === 0 && (!best || count(t.key) > count(best.key))) best = t;
            }
            if (key !== wish) { wish = key; since = s; } else if (!here && Math.abs(s - since) > STEADY_S && sets.every((t) => t.ready)) make(key);
            shown = best;
            if (best) best.used = ++uses;
            return best?.twins ?? null;
        },
        /** Everything anew: another tier's defines, a lost context. */
        clear() { gen++; sets.forEach(drop); sets = []; shown = null; wish = -1; },
        /** For the tests and the diagnostics: which kinds the programs in use leave out. */
        get out() { return shown ? KINDS.filter((k, i) => shown.key >> i & 1).map((k) => k.id) : []; },
        dispose() { this.clear(); none.dispose(); },
    };
}
function count(n) { let c = 0; for (; n; n &= n - 1) c++; return c; }
