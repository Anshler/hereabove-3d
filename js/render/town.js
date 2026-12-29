/**
 * The town's fine shape in the sky view (geo/town.js), a part of render/scenery.js: one opaque mesh (roofs,
 * parapets, tanks, balconies, signs, posts) drawn by azimuth sectors, and one blended (wires, railings,
 * paint, small lights). At most five draw calls. It also says how many windows are lit at the place's hour.
 */
import * as THREE from 'three';
import { SECTORS } from '../geo/scenery.js';
import { litAt, solarHour } from '../geo/town.js';
import { TOWN_VERT, TOWN_FRAG, FINE_VERT, FINE_FRAG, FINE_CAST_FRAG } from './shaders/town.glsl.js';

const DEG = Math.PI / 180, SECTOR = 360 / SECTORS;
/**
 * A place's things lie sorted by the direction they are in from its middle, and for a moment the eye may stand somewhere else in it (render/steps.js). Which directions
 * from the middle does a look from there meet, that is `half` degrees wide to either side of `az`? All between where the eye is and where it looks.
 * @param {{x:number, y:number}} eye local metres @param {[number, number]} out the middle and half the width of them, degrees; the look's own while one stands in the middle
 */
export function seenFrom(eye, az, half, out) {
    out[0] = az; out[1] = half;
    if (Math.abs(eye.x) + Math.abs(eye.y) < 0.02) return out;
    const off = ((Math.atan2(eye.x, eye.y) / DEG - az) % 360 + 540) % 360 - 180;      // where the eye is, from the look
    if (Math.abs(off) <= half) return out;
    // (Looking back over the middle one sees to both sides of it.)
    if (180 - Math.abs(off) <= half) { out[1] = 180; return out; }
    out[0] = az + (Math.abs(off) - half) / 2 * Math.sign(off);
    out[1] = (Math.abs(off) + half) / 2;
    return out;
}
/** Tiers on which rails and bars throw a shadow of their own. */
const CASTS = new Set(['high', 'max']);
/** What stands in a sector may lean this far out of it (geo/town.js puts wider things in the near group), degrees. */
const LEAN = 18;
/** Smooth noise to tile over walls and streets, one byte a cell: cheaper than working it out per pixel, and its mips cannot shimmer. */
function grain() {
    const n = 128, a = new Uint8Array(n * n);
    for (let i = 0, s = 1; i < a.length; i++) { s = (s * 48271) % 2147483647; a[i] = s >> 8; }
    const t = new THREE.DataTexture(a, n, n, THREE.RedFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
}

/** @param {object} kit see render/scenery.js */
export function createTown(kit) {
    const { rc, uniforms } = kit;
    uniforms.uLit ??= { value: new THREE.Vector3(0.3, 0.3, 1) };       // BUILDING_FRAG reads both too
    uniforms.uGrain = { value: grain() };
    uniforms.uSignal = { value: 16 };
    const solidMat = kit.material('scenery.town', TOWN_VERT, TOWN_FRAG, { side: THREE.DoubleSide });
    // Laid over what is there; the mirror strength in the picture's alpha stays the ground's.
    const laid = { side: THREE.DoubleSide, depthWrite: false, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
    const fineMat = kit.material('scenery.fine', FINE_VERT, FINE_FRAG, laid);
    const paintMat = kit.material('scenery.paint', FINE_VERT, FINE_FRAG, { ...laid, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor });
    const object3d = new THREE.Group(), standIns = new THREE.Group(), fwd = new THREE.Vector3(), casters = [];
    object3d.name = 'scenery.town';
    const [solidIn, ...fineIn] = [solidMat, fineMat, paintMat].map((mat) => new THREE.Mesh(new THREE.BufferGeometry(), mat));
    standIns.add(solidIn);
    let runs = [], groups = null, lat = 0, blink = 0, steps = 0;
    const wedge = [0, 0];
    const shares = [0, 0, 0], left = new THREE.Vector3();

    function meshes(name, part, mat, count, order) {
        const attr = { position: new THREE.BufferAttribute(part.pos, 3), aN: new THREE.BufferAttribute(part.nor, 4, true), aTone: new THREE.BufferAttribute(part.tone, 4, true), aUv: new THREE.BufferAttribute(part.uv, 2, true) };
        const index = new THREE.BufferAttribute(part.index, 1);
        return Array.from({ length: count }, (_, i) => {
            const g = kit.geometry();
            for (const [k, a] of Object.entries(attr)) g.setAttribute(k, a);
            g.setIndex(index);
            const m = new THREE.Mesh(g, mat);
            m.name = `${name}.${i}`;
            m.frustumCulled = m.matrixAutoUpdate = false;
            m.renderOrder = order;
            return m;
        });
    }

    /** @param {(() => void)[]} [later] what it held goes to this list, to be let go of there */
    function clear(later = null) {
        const old = [...new Set([...object3d.children, ...casters.map((c) => c.mesh)].map((m) => m.geometry))], go = () => { for (const g of old) g.dispose(); };
        object3d.clear();
        casters.length = 0;
        runs = [];
        groups = null;
        if (later) later.push(go); else go();
    }

    /** Low has nothing fine to draw, so it does not compile the program either. */
    function setQuality(tier) { for (const m of fineIn) if (tier === 'low') standIns.remove(m); else standIns.add(m); }
    setQuality(kit.tier());

    function prepare(site) {
        const t = site.town, made = [], casts = [];
        let own = null, taken = false;
        if (t?.solid.index.length) {
            // The near group, two runs of sectors, and the whole of it for the shadow map.
            const [near, a, b, all] = meshes('scenery.town', t.solid, solidMat, 4, -48.9);   // after the buildings, which hide more of it than it of them
            near.renderOrder = -49.6;
            near.geometry.setDrawRange(...t.solid.groups[SECTORS]);
            near.visible = t.solid.groups[SECTORS][1] > 0;
            own = [a, b];
            made.push(near, a, b);
            casts.push({ mesh: all });
        }
        const [paint, fine] = t?.fine.groups ?? [];
        for (const [name, mat, order, range] of t ? [['scenery.paint', paintMat, -47.9, paint], ['scenery.fine', fineMat, -46.8, fine]] : []) {
            if (!range[1]) continue;
            const [m] = meshes(name, t.fine, mat, 1, order);
            m.geometry.setDrawRange(...range);
            made.push(m);
            if (mat === fineMat && CASTS.has(site.tier ?? kit.tier())) casts.push({ mesh: m, frag: FINE_CAST_FRAG });
        }
        const geometries = [...new Set([...made, ...casts.map((c) => c.mesh)].map((m) => m.geometry))], loosen = () => { for (const g of geometries) g.dispose(); };
        return {
            geometries, meshes: made, casters: casts, loosen,
            drop() { if (!taken) loosen(); taken = true; },
            take(step, later) {
                clear(later);
                taken = true;
                lat = site.lat;
                blink = t?.blink ?? 0;
                if (own) { runs = own; groups = t.solid.groups; }
                if (made.length) object3d.add(...made);
                casters.push(...casts);
            },
        };
    }
    const install = (site) => prepare(site).take();

    function run(mesh, first, n) {
        const a = n > 0 ? groups[first][0] : 0, last = n > 0 ? groups[first + n - 1] : null, len = last ? last[0] + last[1] - a : 0;
        mesh.visible = len > 0;
        mesh.geometry.setDrawRange(a, len);
    }

    function update(fi) {
        uniforms.uSignal.value = 16 + steps % 1600;
        const E = uniforms.uEast.value, N = uniforms.uNorth.value, U = uniforms.uUp.value, S = uniforms.uSunDir.value;
        uniforms.uLit.value.fromArray(litAt(solarHour(S.dot(E), S.dot(N), S.dot(U), lat), shares));
        const f = uniforms.uFrost.value.x;                   // (in deep winter most have left)
        if (f > 0) uniforms.uLit.value.multiply(left.set(1 - 0.5 * f, 1 - 0.75 * f, 1 - 0.85 * f));
        if (!groups) return;
        const cam = fi.camera || rc.camera;
        cam.getWorldDirection(fwd);
        const alt = Math.asin(Math.min(1, Math.max(-1, fwd.dot(U)))) / DEG, az = Math.atan2(fwd.dot(E), fwd.dot(N)) / DEG;
        const diag = Math.atan(Math.tan(cam.fov * DEG / 2) * Math.hypot(1, cam.aspect)) / DEG;
        let first = 0, count = SECTORS;
        if (Math.abs(alt) + diag < 82) {
            const [mid, half] = seenFrom(uniforms.uEye.value, az, Math.asin(Math.min(1, Math.sin(diag * DEG) / Math.cos(alt * DEG))) / DEG + LEAN, wedge);
            const lo = Math.floor((mid - half) / SECTOR), hi = Math.floor((mid + half) / SECTOR);
            count = Math.min(SECTORS, hi - lo + 1);
            first = count === SECTORS ? 0 : ((lo % SECTORS) + SECTORS) % SECTORS;
        }
        const head = Math.min(count, SECTORS - first);
        run(runs[0], first, head);
        run(runs[1], 0, count - head);
    }

    return {
        object3d, standIns, casters, throwers: [{ mesh: solidIn }, { mesh: fineIn[0], frag: FINE_CAST_FRAG, tiers: CASTS }], prepare, install, clear, update, setQuality,
        /** Only a step (3 s) that changes a signal asks for frames. While things must stand still nobody asks (app/loop.js living), and their clock stands too. */
        get animating() {
            steps = performance.now() / 3000;
            return steps % 1 < 0.11 && (blink >> (Math.floor(steps) & 15) & 1) === 1;
        },
        dispose() { clear(); uniforms.uGrain.value.dispose(); },
    };
}
