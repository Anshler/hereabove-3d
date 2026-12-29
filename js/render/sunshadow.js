/**
 * Shadows of the sky view's real surroundings from the Sun or the Moon (render/scenery.js).
 *
 * The shadows stay valid until the light has moved or the viewer has gone some way off: they are drawn into
 * one depth atlas of four nested squares about him (a hand's breadth fine underfoot, metres fine far
 * out) and redrawn only then, but for the nearest ones while the wind moves the trees (`sway`). A frame just reads them. Beside the depth the atlas keeps how high the caster
 * stands toward the light, so a shadow is sharp at the wall's foot and softens with the caster's distance.
 * Mountains are not in it: the hill map (geo/scenery.js hillMap) knows them.
 *
 * A caster is a mesh whose vertex shader ends in sceneryClip(): the same shader is compiled again with
 * `#define CAST` (scenery.glsl.js PROJECT_CHUNK).
 * @module render/sunshadow
 */
import * as THREE from 'three';

/** Half widths (m) of the four squares. */
export const REACH = [24, 105, 460, 2600];
/** Depth range (m) toward and away from the light; the same number is in the shader. */
export const CAST_RANGE = 3000;
/** Atlas side (texels) and samples per tier. */
const SIZE = { low: 1024, medium: 2048, high: 3072, max: 4096 };
export const SUN_TAPS = { low: 1, medium: 6, high: 10, max: 18 };
/** The light may move this far (degrees) before they are drawn again; farther while time runs fast. */
const MOVED = 0.07, MOVED_FAST = { low: 1.2, medium: 0.8, high: 0.3, max: 0.15 };

/** While leaves move: every how many frames the two nearest squares are drawn again (0: never), by tier. One costs 2 to 3 ms of an integrated GPU at medium. */
const SWAY = { low: [0, 0], medium: [3, 0], high: [2, 4], max: [1, 1] };
/** … and no sooner than so many seconds after the last time, however fast the pictures follow each other: nobody sees a leaf's shadow move finer. */
const SWAY_S = [0.028, 0.056];

const UP = new THREE.Vector3(0, 0, 1);

/** Can the context draw into half-float textures? */
export const floatTargets = (rc) => { const e = rc.renderer?.extensions; return !!e && (e.has('EXT_color_buffer_float') || e.has('EXT_color_buffer_half_float')); };

const CAST_FRAG = /* glsl */`
varying float vCastH;
void main() {
    gl_FragColor = vec4(vCastH, 0.0, 0.0, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/**
 * @param {object} rc RenderContext
 * @param {Record<string, {value:any}>} uniforms the scenery's own; the atlas and its frame are added to them
 */
export function createSunShadow(rc, uniforms) {
    /**
     * One place's shadows: the light's axes when they were drawn, about whom (local metres) and that along X and Y, what throws them, the atlas. For the moments of a step
     * there are two of them (`side`, `use`).
     */
    const side = () => {
        const scene = new THREE.Scene();
        scene.matrixAutoUpdate = scene.matrixWorldAutoUpdate = false;
        return { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), S: new THREE.Vector3(0, 0, 1), O: new THREE.Vector2(), at: new THREE.Vector3(), scene, casters: [], target: null, stale: true, bare: true };
    };
    let now = side(), tier = 'medium';
    const cast = new THREE.Matrix4(), camera = new THREE.Camera(), was = new THREE.Color();
    Object.assign(uniforms, {
        uCastMap: { value: null }, uCastH: { value: null }, uCast: { value: cast },
        uCastX: { value: null }, uCastY: { value: null }, uCastS: { value: null }, uCastO: { value: null },
        uCastE: { value: new THREE.Vector4(...REACH) }, uCastPx: { value: 512 }, uSunSoft: { value: 0.0047 },      // (the Sun's half width: a fleck of light under a tree is its picture, 1/107 as wide as the leaves are far)
    });
    const materials = new Map();
    let swayed = 0;
    const drawn = [-1, -1];
    function bind() {
        const { X, Y, S, O, target } = now, u = uniforms;
        u.uCastX.value = X; u.uCastY.value = Y; u.uCastS.value = S; u.uCastO.value = O;
        u.uCastMap.value = target?.depthTexture ?? null;
        u.uCastH.value = target?.texture ?? null;
        if (target) u.uCastPx.value = target.width / 2;
    }
    bind();

    /** The cast material of a caster: its own vertex shader seen from the light. */
    function materialFor({ mesh, frag, tiers }) {
        const from = mesh.material;
        let m = materials.get(from);
        if (!m) {
            m = new THREE.ShaderMaterial({
                name: `${from.name}.cast`, uniforms: from.uniforms, vertexShader: from.vertexShader, fragmentShader: frag ?? CAST_FRAG,
                defines: { ...from.defines, CAST: '' }, side: THREE.DoubleSide, toneMapped: false,
            });
            m.userData.offscreen = true;                     // (context.js compile)
            m.userData.tiers = tiers ?? from.userData.tiers; // (scenery.js fits)
            materials.set(from, m);
        }
        return m;
    }

    function ensureTarget() {
        const n = SIZE[tier];
        if (now.target && now.target.width === n) return;
        letGo(now);
        // Without float targets the casters' height is not kept, and every edge is equally sharp.
        const target = now.target = new THREE.WebGLRenderTarget(n, n, {
            format: THREE.RedFormat, type: floatTargets(rc) ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
            depthTexture: new THREE.DepthTexture(n, n, THREE.UnsignedIntType),
        });
        target.texture.name = 'scenery.cast';
        target.depthTexture.compareFunction = THREE.LessEqualCompare;
        target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.LinearFilter;
        target.scissorTest = true;
        bind();
    }
    function letGo(s) {
        s.target?.depthTexture.dispose();
        s.target?.dispose();
        s.target = null;
        s.stale = s.bare = true;
    }

    /** Light-space axes for a light in this direction (local axes). */
    function face(dir) {
        const { X, Y, S, O, at } = now;
        S.copy(dir).normalize();
        X.set(-S.y, S.x, 0);
        if (X.lengthSq() < 1e-6) X.set(1, 0, 0);
        X.normalize();
        Y.crossVectors(S, X);
        O.set(at.dot(X), at.dot(Y));
    }

    /** The squares from `i` up to `end`. */
    function draw(i, end) {
        const r = rc.renderer, prev = r.getRenderTarget(), auto = r.autoClear, a = r.getClearAlpha(), { X, Y, S, O, target } = now;
        r.getClearColor(was);
        r.setClearColor(0x000000, 0);
        r.autoClear = true;
        for (const m of now.scene.children) m.visible = !m.userData.idle;
        for (; i < end; i++) {
            const n = SIZE[tier] / 2, e = REACH[i], x = (i & 1) * n, y = (i >> 1) * n;
            cast.set(X.x / e, X.y / e, X.z / e, -O.x / e, Y.x / e, Y.y / e, Y.z / e, -O.y / e, -S.x / CAST_RANGE, -S.y / CAST_RANGE, -S.z / CAST_RANGE, 0, 0, 0, 0, 1);
            target.viewport.set(x, y, n, n);
            target.scissor.set(x, y, n, n);
            r.setRenderTarget(target);
            r.render(now.scene, camera);
        }
        r.setRenderTarget(prev);
        r.setClearColor(was, a);
        r.autoClear = auto;
    }

    return {
        side, letGo,
        /** Whose shadows all the rest is about, and the shaders read. */
        use(s) { now = s; bind(); },
        /** What throws shadows now: [{mesh, frag?}]. The meshes stay where they are; stand-ins share their geometry. */
        setCasters(list) {
            now.scene.clear();
            now.casters = list;
            for (const c of list) {
                const m = c.mesh.isInstancedMesh ? c.mesh.clone() : new THREE.Mesh(c.mesh.geometry, null);
                m.material = materialFor(c);
                m.frustumCulled = false;
                m.userData = c.mesh.userData;               // (idle: another season's leaves)
                m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false;
                now.scene.add(m);
            }
            this.redo();
        },
        /** Everything has to be drawn again (another place, another season's leaves). */
        redo() { now.stale = true; },
        /** Whom the squares lie about from now on (local metres). */
        about(e, n, z) { const { at } = now; if (at.x === e && at.y === n && at.z === z) return; at.set(e, n, z); now.stale = true; },
        /**
         * Draws the four squares again when the light has moved.
         * @param {THREE.Vector3} dir toward the light, local axes
         * @param {boolean} fast time runs fast: every frame would want its own shadows
         * @param {boolean} on any light falls. A new atlas is drawn once even without: a shader that finds an
         *   empty one bound draws nothing at all
         * @returns {boolean} whether they were drawn
         */
        update(dir, fast, on) {
            ensureTarget();
            // (Nothing throws shadows here: the last place's are wiped once, then there is nothing to do.)
            if (!now.bare && (!on || dir.z < -0.06 || (!now.casters.length && !now.stale))) return false;
            if (!now.stale && Math.acos(Math.min(1, now.S.dot(dir))) * 57.2958 < (fast ? MOVED_FAST[tier] : MOVED)) return false;
            face(dir);
            draw(0, 4);
            now.stale = now.bare = false;
            return true;
        },
        /** The trees are moving in the wind, and what they throw on the ground near by moves with them. Once a frame. @param {number} s the time (s) @returns {boolean} whether something was drawn */
        sway(s) {
            const [near, next] = SWAY[tier];
            swayed = (swayed + 1) % 60;
            if (now.stale || now.bare || !now.casters.length || now.S.z < 0.02) return false;
            const due = (i, every, turn) => every > 0 && swayed % every === turn && !(s >= drawn[i] && s - drawn[i] < SWAY_S[i]);
            const a = due(0, near, 0), b = due(1, next, 1 % (next || 1));
            if (a) { draw(0, 1); drawn[0] = s; }
            if (b) { draw(1, 2); drawn[1] = s; }
            return a || b;
        },
        /** One square (0 to 3) of a place that is not shown yet, one a frame: after the last it needs no other for a while. */
        part(i, dir) {
            ensureTarget();
            if (!i) face(dir);
            draw(i, i + 1);
            if (i === 3) now.stale = now.bare = false;
        },
        /** Makes sure an atlas is bound that can be read (all light). */
        ready() { if (now.bare) this.update(UP, false, false); },
        /** The cast material of a caster, for the stand-ins that have it compiled in time. */
        materialFor,
        setQuality(name) {
            tier = SIZE[name] ? name : 'medium';
            for (const [from, m] of materials) { m.defines = { ...from.defines, CAST: '' }; m.needsUpdate = true; }
            now.stale = true;
        },
        dispose() {
            letGo(now);
            for (const m of materials.values()) m.dispose();
            materials.clear();
            now.scene.clear();
        },
        /** Lets go of the atlas (the context is lost); the next update makes another. */
        release() { letGo(now); bind(); },
    };
}
