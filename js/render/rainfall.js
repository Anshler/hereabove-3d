/**
 * The falling rain of the sky view (render/weather.js says how much, how it slants and in what light): one instanced draw of
 * streaks, each a drop's way while a picture is taken (shaders/rain.glsl.js STREAK_*). Some fall about the viewer, some about
 * every street lamp near by, where rain is seen best. Snow (weather.js has its flakes) goes the same way.
 *
 * In a post chain they are drawn over the finished picture, after the long exposure and the supersampling mean and before the
 * bloom (RainPass, put there by postfx.js setRain): in the scene itself every drop would go into some five frames and hang in the
 * air as a string of beads. The picture beneath them is kept, so between two frames of the scene the rain alone goes on at the
 * display's own rate (postfx.js renderRain, app/loop.js). Without a chain (the low tier) they are part of the scene.
 * @module render/rainfall
 */
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { ramp as smooth } from '../core/weather-taste.js';
import { STREAK_VERT, STREAK_FRAG, COPY_VERT, COPY_FRAG } from './shaders/rain.glsl.js';

/** Drops about the viewer, and about all the lamps together. */
export const DROPS = { low: [2200, 3200], medium: [5000, 8000], high: [9000, 14000], max: [13000, 22000] };
/** Lamps farther than this (m) light no drops of their own; so many of the nearest light those about the viewer. */
const LAMP_M = 90, NEAR = 4;
/** How long a picture is open (s): a streak is as long as the drop's way in it. Fading in and out, it looks like one of 1/50. */
const OPEN_S = 1 / 30;

/** How many of the drops there are (0…1) at a rate (mm/h): even light rain is plain to see before a light. */
export const shareOf = (rate) => (rate > 0 ? 0.28 + 0.72 * smooth(0, 6, rate) : 0);
/** How fast they fall (m/s). */
export const speedOf = (rate) => 7.4 + 1.8 * smooth(0, 5, rate);

/**
 * Which lamps get drops of their own, nearest first, and how many each: the larger it stands in the picture, the more.
 * @param {ArrayLike<number>|null} lamps x, y, z, turn … (m about the viewer)
 * @param {number} room drops for all of them
 * @returns {{i:number, n:number}[]} index of its first number, drops
 */
export function swarmsOf(lamps, room) {
    const near = [];
    for (let i = 0; lamps && i < lamps.length; i += 4) {
        const r = Math.hypot(lamps[i], lamps[i + 1]);
        if (r < LAMP_M) near.push({ i, r, k: Math.min(1, Math.max(0.1, 9 / r)) });
    }
    near.sort((a, b) => a.r - b.r);
    const all = near.reduce((s, l) => s + l.k, 0), each = Math.min(room / Math.max(all, 1e-6), room * 0.22);
    return near.map(({ i, k }) => ({ i, n: Math.floor(each * k) }));
}

/**
 * The drops over the finished picture, in a target of their own that the later passes go on with: the picture without them
 * stays as it is. The target is there only while it rains.
 */
class RainPass extends Pass {
    constructor(mesh, snow) {
        super();
        this.needsSwap = false;
        this.enabled = false;
        this.mesh = mesh;
        this.meshes = [mesh, snow];
        /** The composer and the camera it is drawn with, the scene's depth (postfx.js). */
        this.composer = this.camera = this.depth = null;
        /** The picture it was drawn over last, until that is gone. */
        this.from = null;
        /** What says how much of the picture that lightning lights (supersample.js `lit`) shows now: render/storm.js. */
        this.flash = this.mean = null;
        /** The bloom of the scene's last frame, in a frame of the rain's own: it hardly changes, and is a third of the work. */
        this.glow = null;
        /** @type {THREE.WebGLRenderTarget|null} */
        this.target = null;
        this._copy = new THREE.ShaderMaterial({ name: 'rain.copy', uniforms: { tPic: { value: null }, tGlow: { value: null }, uGlow: { value: 0 }, tLit: { value: null }, uLit: { value: 0 } }, vertexShader: COPY_VERT, fragmentShader: COPY_FRAG, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
        this._quad = new FullScreenQuad(this._copy);
    }

    /** Another thing that falls (render/storm.js: hail). */
    add(mesh) { this.meshes.push(mesh); }

    get materials() { return [this._copy, ...this.meshes.map((m) => m.material)]; }

    /** Another size, other buffers: what it was drawn over is no more. */
    setSize(w, h) {
        this.from = null;
        if (this.target && (this.target.width !== Math.floor(w) || this.target.height !== Math.floor(h))) this.release();
    }

    render(renderer, _writeBuffer, readBuffer) {
        const u = this.mesh.material.uniforms, c = this._copy.uniforms, autoClear = renderer.autoClear;
        this.target ??= new THREE.WebGLRenderTarget(readBuffer.width, readBuffer.height, { type: readBuffer.texture.type, depthBuffer: false, stencilBuffer: false });
        this.from = readBuffer;
        c.tPic.value = u.tPic.value = readBuffer.texture;
        c.tGlow.value = this.glow;
        c.uGlow.value = this.glow ? 1 : 0;
        c.tLit.value = this.mean?.lit ?? null;
        c.uLit.value = c.tLit.value && this.flash ? this.flash.k : 0;
        if (c.uLit.value > 0.3) u.tPic.value = c.tLit.value;      // (or they would hang black before a sky full of light)
        u.tDepth.value = this.depth;
        u.uRes.value.set(readBuffer.width, readBuffer.height);
        renderer.autoClear = false;
        renderer.setRenderTarget(this.target);
        this._quad.render(renderer);
        for (const m of this.meshes) if (m.visible) renderer.render(m, this.camera);
        renderer.autoClear = autoClear;
        this.composer.readBuffer = this.target;
    }

    /** Gives the target back (no rain, another chain, a lost context). */
    release() {
        this.target?.dispose();
        this.target = this.from = null;
    }

    dispose() {
        this.release();
        for (const m of this.materials) m.dispose();
    }
}

/**
 * @param {object} rc RenderContext
 * @param {{quad:THREE.BufferGeometry, seeds:THREE.InstancedBufferAttribute, flakes:THREE.Mesh}} o a plane of 2 × 2, four random numbers
 *   an instance; the snow as it is drawn in the scene
 */
export function createRainfall(rc, { quad, seeds, flakes }) {
    const V3 = () => ({ value: new THREE.Vector3() });
    const uniforms = {
        uFall: V3(), uFallB: V3(), uFallC: V3(), uRainK: { value: new THREE.Vector4() }, uRainL: { value: new THREE.Vector4() }, uEye: { value: new THREE.Vector4(0, 0, 1.7, 0) },
        uNear: { value: Array.from({ length: NEAR }, () => new THREE.Vector4()) }, uRes: { value: new THREE.Vector2(1, 1) }, uRainCol: V3(),
    };
    const material = (name, defines, more, blendSrcAlpha) => new THREE.ShaderMaterial({
        name, defines: { NEAR_LAMPS: NEAR, ...defines }, uniforms: { ...uniforms, ...more }, vertexShader: STREAK_VERT, fragmentShader: STREAK_FRAG,
        transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha, blendDstAlpha: THREE.OneFactor,
    });
    const most = DROPS.max[0] + DROPS.max[1], geometry = new THREE.InstancedBufferGeometry();
    const beside = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4);
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setIndex(quad.getIndex());
    geometry.setAttribute('iSeed', seeds);
    geometry.setAttribute('iLamp', beside);
    const mesh = (m, name) => {
        const o = new THREE.Mesh(geometry, m);
        o.name = name; o.frustumCulled = false; o.matrixAutoUpdate = false;
        return o;
    };
    /** In the scene, for a renderer without a post chain. */
    const plain = mesh(material('rain.plain', {}, {}, THREE.ZeroFactor), 'weather.rain');
    const tDepth = { value: null }, over = mesh(material('rain.over', { OVER: '' }, { tPic: { value: null }, tDepth }, THREE.ZeroFactor), 'rain'), f = flakes.material.uniforms;
    const snow = mesh(flakes.material.clone(), 'snow');
    snow.geometry = flakes.geometry;
    Object.assign(snow.material, { name: 'snow.over', defines: { OVER: '' }, uniforms: { ...f, uRes: uniforms.uRes, tDepth } });
    const pass = new RainPass(over, snow);
    let tier = 'medium', lamps, about = 0, all = 0, lastS = NaN, speed = 8, held = 0, wasX = 0, wasY = 0;

    /** Deals the drops out: first those about the viewer, then every lamp's. */
    function deal() {
        const a = beside.array, [free, room] = DROPS[tier], near = uniforms.uNear.value, swarms = swarmsOf(lamps, room);
        let n = about = free;
        for (let k = 0; k < free; k++) a[k * 4 + 3] = -1;
        for (const s of swarms) for (let k = 0; k < s.n; k++, n++) for (let c = 0; c < 4; c++) a[n * 4 + c] = lamps[s.i + c];
        all = n;
        for (let k = 0; k < NEAR; k++) { const s = swarms[k]; if (s) near[k].fromArray(lamps, s.i); else near[k].set(0, 0, 1e4, 9); }
        beside.needsUpdate = true;
    }

    const rain = {
        /** For the ground and the mirrors (render/scenery.js, render/air.js): strength 0…1 there; metres fallen, seconds, direction, light. */
        k: 0, fallen: 0, time: 0, dir: new THREE.Vector3(0, 0, -1), col: new THREE.Vector3(),
        /** Lightning (render/storm.js), or null. */
        flash: null, res: uniforms.uRes, depth: tDepth,
        /** The rainbow (weather.js): how plain; the point opposite the Sun, local axes; its light, w: how pale; how far the showers have gone. */
        bow: { k: 0, go: 0, dir: new THREE.Vector3(0, 0, -1), col: new THREE.Vector4() },
        /** Are there drops or flakes to draw, or is there a thunderstorm? */
        on: false,
        /** Does any of it move now? (A dry storm is still between two flashes.) */
        get falls() { return rain.on && (over.visible || snow.visible || rain.flash?.stirs === true); },
        plain, pass,
        /** Falls on to a moment (s): with every frame of the scene, and between them. */
        step(timeS) {
            const dt = Math.min(Math.max(timeS - lastS, 0), 0.06) || 0;
            lastS = timeS;
            rain.time = timeS % 1000;
            rain.fallen = (rain.fallen + dt * speed) % 4096;
            // (A flash lasts no time at all: in it the drops hang still, each a point.)
            const s = rain.flash, K = uniforms.uRainK.value;
            s?.step(timeS);
            if (!(s?.freeze > 0)) held = rain.fallen;
            K.x = held;
            rain.still(s ? s.freeze : 0);
            uniforms.uRainCol.value.copy(rain.col);
            if (s) uniforms.uRainCol.value.add(s.drops);
            f.uTime.value = rain.time;
            const gone = f.uSnowO.value.addScaledVector(f.uSnowV.value, dt), m = rc.mood;
            // (Whoever goes through it leaves it behind: the flakes are counted from the eye.)
            if (m?.eye) {
                const x = m.eye.x + m.walk.x, y = m.eye.y + m.walk.y;
                if (Math.abs(x - wasX) + Math.abs(y - wasY) < 8) { gone.x -= x - wasX; gone.y -= y - wasY; }
                wasX = x; wasY = y;
            }
            if (gone.lengthSq() > 4e6) gone.set(0, 0, 0);
        },
        /** How far the drops hang still, 0…1. */
        still(k) { uniforms.uRainK.value.y = speed * OPEN_S * (1 - 0.8 * k); },
        /**
         * @param {{rate:number, x:number, y:number, shown:number, snows:boolean}} o mm/h; the wind (m/s, local axes); how much of the rain is
         *   to be seen (0…1); does it snow, too or instead
         */
        update({ rate, x, y, shown, snows }) {
            const rains = rate > 0 && shown > 0;
            rain.on = rains || !!snows || rain.flash?.on === true;
            pass.flash = rain.flash;
            pass.enabled = rain.on && rc.rains === true;
            over.visible = rains;
            snow.visible = !!snows;
            plain.material.visible = rains && !pass.enabled;
            if (!rains) return;
            const mood = rc.mood, there = mood?.k > 0.02, u = uniforms, v = u.uFall.value.set(x * 0.55, y * 0.55, -speedOf(rate));
            speed = v.length();
            rain.dir.copy(v.multiplyScalar(1 / speed));
            u.uFallB.value.set(1, 0, 0).addScaledVector(v, -v.x).normalize();
            u.uFallC.value.crossVectors(v, u.uFallB.value);
            if (lamps !== (mood?.lamps ?? null)) { lamps = mood?.lamps ?? null; deal(); }
            const night = there ? mood.night.value : 0;
            u.uRainK.value.z = shareOf(rate); u.uRainK.value.w = shown;
            u.uRainL.value.set(night > 0 ? night * mood.display.value * mood.k : 0, night, 0, there ? mood.mist.x * 0.6 : 0);
            if (mood?.eye) u.uEye.value.copy(mood.eye);
            geometry.instanceCount = night > 0 ? all : about;
            if (!pass.enabled) rc.renderer.getDrawingBufferSize(u.uRes.value);
        },
        /** @param {THREE.Matrix4} m the local axes */
        setAxes(m) { for (const o of [plain, ...pass.meshes]) { o.matrix.copy(m); o.matrixWorldNeedsUpdate = true; } },
        setQuality(name) { tier = DROPS[name] ? name : 'medium'; lamps = undefined; },
        dispose() {
            rc.setRain?.(null);
            pass.dispose();
            plain.material.dispose();
            geometry.dispose();
        },
    };
    rc.rain = rain;
    rc.setRain?.(rain);
    return rain;
}
