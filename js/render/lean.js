/**
 * Lean programs for the moment (render/scenery.js). The surroundings' shaders know every weather and every hour, each behind a uniform that is neutral
 * outside of it. What a pixel does not run still costs it: Direct3D and the driver keep room for all of it in their registers and fall back to
 * slower code (on an integrated GPU a dry noon paid 3 of 18 ms for rain, snow, fog and lamps). So once the place stands and the light has been of the same
 * kind for a while, every material gets a twin in which what is neutral now is a constant, and the compiler leaves it out. The picture is the same: a single
 * pixel may round by one step of 255. Anything that is no longer neutral puts the full program back in the same frame; a twin that knows more than it needs still serves.
 *
 * The twins are linked beside the drawing (KHR_parallel_shader_compile, else there are none) and drawn once each while the camera rests, or one by one
 * while it never does, like everything that comes later here (scenery.js `tide`).
 *
 * A place somebody waits for is first seen with a set of its own (`open`): the full programs take a driver that has never linked them eight seconds, what
 * leaves out the weathers and hours that are not now and the photographed surfaces, which come later anyway, three or four. It serves from the first mist on,
 * so nothing is taken for granted of how far the place has come. Until the full programs are here (`full`) nothing else may be drawn with them: a picture that asks for a program
 * still being linked stands still until it is.
 * @module render/lean
 */
import * as THREE from 'three';

/** What stands: true of every twin. (uBeams: the low tier has no air pass.) */
const STANDS = { uReveal: 1, uEnter: 1, uCover: 1, uOpaque: 1, uProbe: 1 };
/**
 * What the first set of a place does without instead (null: not defined at all): the photographed surfaces, which are not in yet (render/matter.js; as a constant nought they
 * would still cost their compiler a second), and with them, till the full programs come, the writing on signs and the fine relief of walls: 38 % of the houses' program.
 */
const BARE = Object.freeze({ MATTER: null, WALLS: 0, UNREAD: '' });
/**
 * The kinds of weather and hour: is it neutral now (u: the uniforms, far: a height (m) no land here comes near), and what the shaders then may take for granted. A name with
 * a dot is one number of a vector whose others go on.
 */
export const KINDS = [
    { id: 'wet', off: (u) => !(u.uWet.value > 0 || u.uPool.value > 0 || u.uRain.value.x > 0), is: { uWet: 0, uPool: 0, 'uRain.x': 0 } },
    { id: 'winter', off: (u, far) => { const f = u.uFrost.value, h = u.uHoar.value; return !(u.uSnow.value > 0 || f.x > 0 || f.y > 0 || f.z > 0 || h.x > 0 || h.z > 0 || u.uBlow.value.w > 0) && h.y > far; }, is: { uSnow: 0, 'uFrost.x': 0, 'uFrost.y': 0, 'uFrost.z': 0, 'uHoar.x': 0, 'uHoar.y': 1e5, 'uHoar.z': 0, 'uBlow.w': 0 } },
    { id: 'fog', off: (u) => !(u.uFogL.value.w > 0), is: { 'uFogL.a': 0 } },
    { id: 'flash', off: (u, far, flash) => !flash, is: { uFlash: 'vec4(0.0, 0.0, 0.0, 1.0)' } },
    { id: 'night', off: (u) => !(u.uNightK.value > 0 || u.uSgDome.value > 0), is: { uNightK: 0, uSgDome: 0, uStreaks: 0 } },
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
 * @param {{materials:() => THREE.ShaderMaterial[], standIns:THREE.Group, later:(draw:THREE.Object3D, wanted:() => boolean, done:() => void) => void,
 *   troupe?:(twins:Map<THREE.Material, THREE.Material>) => THREE.Object3D, soon?:(root:THREE.Object3D) => void}} o the full materials; where rc.compile() finds
 *   a program's stand-in; draws one of them once, when the camera rests or has moved for long; all a place is drawn with, in the twins' dress, for the first set, and has it drawn once at once
 */
export function createLean(rc, uniforms, { materials, standIns, later, troupe = null, soon = () => {} }) {
    /** @type {{key:number, open:Promise<void>|null, ready:boolean, used:number, twins:Map<THREE.Material, THREE.Material>}[]} by the kinds they leave out, a bit each; `open`: a place's first set */
    let sets = [], shown = null, wish = -1, since = 0, uses = 0, gen = 0;
    const none = new THREE.BufferGeometry();

    function twinOf(m, is) {
        const t = new THREE.ShaderMaterial();
        THREE.Material.prototype.copy.call(t, m);
        return Object.assign(t, { name: `${m.name}.lean`, uniforms: m.uniforms, defines: { ...m.defines }, vertexShader: m.vertexShader, fragmentShader: leanOf(m.fragmentShader, is) });
    }
    function drop(s) { for (const t of s.twins.values()) t.dispose(); }

    const able = () => !!rc.renderer?.extensions?.has?.('KHR_parallel_shader_compile');
    /** The kinds that are neutral now, a bit each. */
    function keyNow(far, flash) {
        let key = 0;
        for (let i = 0; i < KINDS.length; i++) if (KINDS[i].off(uniforms, far, flash)) key |= 1 << i;
        return key;
    }
    /** Does a set leave out nothing that is there? */
    const serves = (t, key) => (t.key & ~key) === 0;
    const bare = () => !(uniforms.uMatterK?.value > 0);

    function begin(key, is, bare = null) {
        KINDS.forEach((k, i) => { if (key >> i & 1) Object.assign(is, k.is); });
        const set = { key, open: null, ready: false, used: ++uses, twins: new Map(materials().filter((m) => !(bare && m.userData.late)).map((m) => [m, twinOf(m, is)])) };
        if (bare) for (const t of set.twins.values()) for (const [k, v] of Object.entries(bare)) if (v === null) delete t.defines[k]; else t.defines[k] = v;
        if (sets.length >= KEPT) {
            const old = sets.filter((s) => s !== shown).sort((a, b) => a.used - b.used)[0];
            sets.splice(sets.indexOf(old), 1);
            drop(old);
        }
        sets.push(set);
        return set;
    }

    function make(key) {
        const set = begin(key, { ...STANDS, uBeams: uniforms.uBeams.value }), mine = gen;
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
         * A place's first set for the hour and the weather it is, all of it at once: nobody sees anything yet that could stand still. One that is on its way and will do is not made again.
         * @returns {Promise<void>|null} once it is linked; null: a browser that would link it in the way of everything
         */
        open(far, flash) {
            if (!troupe || !able()) return null;
            const key = keyNow(far, flash), have = sets.find((t) => t.open && serves(t, key));
            if (have) return have.open;
            // (While time runs away or the weather is only being heard of: no more than two at once.)
            const busy = sets.filter((t) => t.open && !t.ready);
            if (busy.length > 1) return Promise.race(busy.map((t) => t.open));
            const set = begin(key, {}, BARE), root = troupe(set.twins), mine = gen;
            return (set.open = Promise.resolve(rc.compile?.({ paced: true, quiet: true, only: { root } })).catch(() => {}).then(() => {
                if (mine !== gen || !sets.includes(set)) return;
                soon(root);
                set.ready = true;
            }));
        },
        /** Has this material a twin in any set? */
        twinned: (m) => sets.some((t) => t.twins.has(m)),
        /** How much of the first set is linked (0…1), by the length of its programs: the longest take the longest. */
        get share() {
            const set = sets.findLast((t) => t.open);
            if (!set) return 0;
            let all = 0, done = 0;
            for (const t of set.twins.values()) { const n = t.fragmentShader.length; all += n; if (rc.renderer.properties.get(t).currentProgram?.isReady()) done += n; }
            return done / all;
        },
        /** A twin of it that is linked, or null. */
        twin: (m) => sets.find((t) => t.ready)?.twins.get(m) ?? null,
        /** Is there a first set to draw this hour and weather with? */
        opens(far, flash) { const key = keyNow(far, flash); return bare() && sets.some((t) => t.open && t.ready && serves(t, key)); },
        /**
         * Which programs to draw with now.
         * @param {boolean} stands the place is all there and nothing of it moves in
         * @param {number} far a height (m) no land here comes near @param {boolean} flash lightning may strike
         * @param {number} s the loop's clock
         * @param {boolean} [full] are the full programs linked? Until then what was drawn with last goes on being, for a moment too long, where nothing better is here
         * @returns {Map<THREE.Material, THREE.Material>|null} a twin for each material, or null: the full ones
         */
        pick(stands, far, flash, s, full = true) {
            const last = shown;
            shown = null;
            if (!able()) { wish = -1; return null; }
            const key = keyNow(far, flash), firsts = full ? sets.filter((q) => q.open) : [];
            // (The full programs are here: a first set knows nothing of the surfaces, the writing and the walls' relief. Its leaner successor is made at once.)
            for (const t of firsts) { sets.splice(sets.indexOf(t), 1); drop(t); }
            if (firsts.length && stands) { wish = key; since = s - 2 * STEADY_S; }
            // (The leanest of those that leave out nothing that is there; a first set only where there is no other.)
            let best = null, here = false;
            const worth = (t) => (t.open ? 0 : 100) + count(t.key);
            for (const t of sets) {
                here ||= !t.open && t.key === key;
                if (t.ready && serves(t, key) && (t.open ? bare() : stands) && (!best || worth(t) > worth(best))) best = t;
            }
            // (Nothing at all to draw with is worse than a moment of the wrong weather: the full ones would hold the picture still for seconds.)
            if (!best && !full) best = last && sets.includes(last) ? last : sets.findLast((t) => t.open && t.ready) ?? null;
            if (!stands || !full) wish = -1;
            else if (key !== wish) { wish = key; since = s; } else if (!here && Math.abs(s - since) > STEADY_S && sets.every((t) => t.ready || t.open)) make(key);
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
