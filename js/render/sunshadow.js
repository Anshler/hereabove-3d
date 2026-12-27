/**
 * Shadows of the sky view's real surroundings from the Sun or the Moon (render/scenery.js).
 *
 * The viewer only turns and rises, so the shadows stay valid until the light has moved: they are drawn into
 * one depth atlas of four nested squares about the viewer (a hand's breadth fine underfoot, metres fine far
 * out) and redrawn only then. A frame just reads them. Beside the depth the atlas keeps how high the caster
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
    const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), S = new THREE.Vector3(0, 0, 1);
    const cast = new THREE.Matrix4(), scene = new THREE.Scene(), camera = new THREE.Camera(), was = new THREE.Color();
    scene.matrixAutoUpdate = scene.matrixWorldAutoUpdate = false;
    Object.assign(uniforms, {
        uCastMap: { value: null }, uCastH: { value: null }, uCast: { value: cast },
        uCastX: { value: X }, uCastY: { value: Y }, uCastS: { value: S },
        uCastE: { value: new THREE.Vector4(...REACH) }, uCastPx: { value: 512 }, uSunSoft: { value: 0.008 },
    });
    let tier = 'medium', target = null, casters = [], stale = true, bare = true;
    const materials = new Map();

    /** The cast material of a caster: its own vertex shader seen from the light. */
    function materialFor({ mesh, frag }) {
        const from = mesh.material;
        let m = materials.get(from);
        if (!m) {
            m = new THREE.ShaderMaterial({
                name: `${from.name}.cast`, uniforms: from.uniforms, vertexShader: from.vertexShader, fragmentShader: frag ?? CAST_FRAG,
                defines: { ...from.defines, CAST: '' }, side: THREE.DoubleSide, toneMapped: false,
            });
            m.userData.offscreen = true;                     // (context.js compile)
            materials.set(from, m);
        }
        return m;
    }

    function ensureTarget() {
        const n = SIZE[tier];
        if (target && target.width === n) return;
        target?.depthTexture.dispose();
        target?.dispose();
        // Without float targets the casters' height is not kept, and every edge is equally sharp.
        target = new THREE.WebGLRenderTarget(n, n, {
            format: THREE.RedFormat, type: floatTargets(rc) ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
            depthTexture: new THREE.DepthTexture(n, n, THREE.UnsignedIntType),
        });
        target.texture.name = 'scenery.cast';
        target.depthTexture.compareFunction = THREE.LessEqualCompare;
        target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.LinearFilter;
        target.scissorTest = true;
        uniforms.uCastMap.value = target.depthTexture;
        uniforms.uCastH.value = target.texture;
        uniforms.uCastPx.value = n / 2;
        stale = bare = true;
    }

    /** Light-space axes for a light in this direction (local axes). */
    function face(dir) {
        S.copy(dir).normalize();
        X.set(-S.y, S.x, 0);
        if (X.lengthSq() < 1e-6) X.set(1, 0, 0);
        X.normalize();
        Y.crossVectors(S, X);
    }

    function draw(i) {
        const r = rc.renderer, n = SIZE[tier] / 2, e = REACH[i], x = (i & 1) * n, y = (i >> 1) * n;
        cast.set(X.x / e, X.y / e, X.z / e, 0, Y.x / e, Y.y / e, Y.z / e, 0, -S.x / CAST_RANGE, -S.y / CAST_RANGE, -S.z / CAST_RANGE, 0, 0, 0, 0, 1);
        target.viewport.set(x, y, n, n);
        target.scissor.set(x, y, n, n);
        r.setRenderTarget(target);
        r.render(scene, camera);
    }

    return {
        /** What throws shadows now: [{mesh, frag?}]. The meshes stay where they are; stand-ins share their geometry. */
        setCasters(list) {
            scene.clear();
            casters = list;
            for (const c of list) {
                const m = c.mesh.isInstancedMesh ? c.mesh.clone() : new THREE.Mesh(c.mesh.geometry, null);
                m.material = materialFor(c);
                m.frustumCulled = false;
                m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false;
                scene.add(m);
            }
            this.redo();
        },
        /** Everything has to be drawn again (another place, another season's leaves). */
        redo() { stale = true; },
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
            if (!bare && (!on || dir.z < -0.06 || (!casters.length && !stale))) return false;
            if (!stale && Math.acos(Math.min(1, S.dot(dir))) * 57.2958 < (fast ? MOVED_FAST[tier] : MOVED)) return false;
            const r = rc.renderer, prev = r.getRenderTarget(), auto = r.autoClear, a = r.getClearAlpha();
            r.getClearColor(was);
            r.setClearColor(0x000000, 0);
            r.autoClear = true;
            face(dir);
            for (let i = 0; i < 4; i++) draw(i);
            stale = bare = false;
            r.setRenderTarget(prev);
            r.setClearColor(was, a);
            r.autoClear = auto;
            return true;
        },
        /** Makes sure an atlas is bound that can be read (all light). */
        ready() { if (bare) this.update(UP, false, false); },
        /** The cast material of a caster, for the stand-ins that have it compiled in time. */
        materialFor,
        setQuality(name) {
            tier = SIZE[name] ? name : 'medium';
            for (const [from, m] of materials) { m.defines = { ...from.defines, CAST: '' }; m.needsUpdate = true; }
            stale = true;
        },
        dispose() {
            target?.depthTexture.dispose();
            target?.dispose();
            for (const m of materials.values()) m.dispose();
            materials.clear();
            scene.clear();
        },
        /** Lets go of the atlas (the context is lost); the next update makes another. */
        release() { target?.depthTexture.dispose(); target?.dispose(); target = null; stale = bare = true; },
    };
}
