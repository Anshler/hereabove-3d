// js/ui/shortcuts.js: Space and P play and pause; in the sky view over the real surroundings Space
// (Page Up) held rises and Shift held alone (Page Down) sinks, and nothing else ever moves the eye.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createStore } from '../js/core/store.js';

/** The handler on a fake window: down/up(code, event fields), fire(type, event), and what it called. */
async function rig(state) {
    const on = {};
    globalThis.window = { addEventListener: (n, fn) => { on[n] = fn; }, removeEventListener: (n) => { delete on[n]; } };
    globalThis.Element ??= class {};
    const { bindShortcuts } = await import('../js/ui/shortcuts.js');
    const store = createStore({ view: { mode: 'sky' }, status: { scenery: 'ready' }, ...state });
    const calls = [];
    const clock = { playing: true, toggle() { this.playing = !this.playing; calls.push('toggle'); }, goLive() { calls.push('live'); }, step() { calls.push('step'); } };
    let dir = 0;
    const ui = { flash() {}, act(name, d) { if (name === 'stayHere') return ui.going ? !(ui.going = false) : false; if (name !== 'lift') { calls.push(name); return true; } dir = d; return !!d; } };
    const off = bindShortcuts({ store, clock, ui, actions: { toggleLayer() {} } });
    const ev = (code, o) => ({ code, key: code.startsWith('Shift') ? 'Shift' : code, repeat: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false,
        target: null, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...o });
    return {
        store, calls, on, ui, get dir() { return dir; },
        down(code, o) { const e = ev(code, o); on.keydown(e); return e; },
        up(code, o) { on.keyup(ev(code, o)); },
        end() { off(); delete globalThis.window; },
    };
}
const inside = (...sels) => ({ closest: (q) => (sels.some((s) => q.includes(s)) ? {} : null) });

test('Space rises while held where the eye can rise, and plays or pauses elsewhere; P always plays or pauses', async () => {
    const k = await rig();
    const e = k.down('Space');
    assert.equal(k.dir, 1);
    assert.equal(e.defaultPrevented, true, 'the page does not scroll');
    k.down('Space', { repeat: true });
    assert.equal(k.dir, 1);
    k.up('Space');
    assert.equal(k.dir, 0);
    assert.deepEqual(k.calls, []);
    k.down('KeyP');
    assert.deepEqual(k.calls, ['toggle']);
    k.store.set({ status: { scenery: 'loading' } });
    k.down('Space');
    assert.equal(k.dir, 1, 'on its way counts');
    k.up('Space');
    for (const patch of [{ status: { scenery: 'none' } }, { status: { scenery: 'off' } }, { status: { scenery: 'ready' }, view: { mode: 'orbit' } },
        { view: { mode: 'sky' }, host: { id: 'mars' } }]) {
        k.store.set(patch);
        k.calls.length = 0;
        k.down('Space');
        k.down('Space', { repeat: true });
        k.up('Space');
        k.down('KeyP');
        assert.equal(k.dir, 0);
        assert.deepEqual(k.calls, ['toggle', 'toggle'], `${JSON.stringify(patch)}: once a press`);
    }
    k.end();
});

test('Shift sinks only when held alone for a moment', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const k = await rig();
        k.down('ShiftLeft');
        mock.timers.tick(100);
        assert.equal(k.dir, 0, 'not yet');
        mock.timers.tick(30);
        assert.equal(k.dir, -1);
        k.down('ShiftLeft', { repeat: true });
        k.up('ShiftLeft');
        assert.equal(k.dir, 0);
        // A tap.
        k.down('ShiftRight'); k.up('ShiftRight');
        mock.timers.tick(500);
        assert.equal(k.dir, 0);
        // Chords, quick or slow: the other key's own meaning, and no more sinking until Shift is pressed again.
        for (const [code, wait] of [['KeyN', 50], ['KeyM', 50], ['Comma', 300], ['ArrowUp', 300], ['Tab', 50]]) {
            k.down('ShiftLeft');
            mock.timers.tick(wait);
            k.down(code, { shiftKey: true });
            assert.equal(k.dir, 0, code);
            k.down('ShiftLeft', { repeat: true });
            mock.timers.tick(500);
            assert.equal(k.dir, 0, `${code}: still`);
            k.up(code); k.up('ShiftLeft');
        }
        assert.deepEqual(k.calls, ['setNightVision', 'toggleLayer', 'step']);
        // Shift with a click (the step buttons), with Ctrl, while typing.
        k.down('ShiftLeft'); k.on.pointerdown({}); mock.timers.tick(500);
        assert.equal(k.dir, 0);
        k.up('ShiftLeft');
        k.down('ShiftLeft'); mock.timers.tick(200); k.on.pointerdown({});
        assert.equal(k.dir, 0);
        k.up('ShiftLeft');
        k.down('ShiftLeft', { ctrlKey: true }); mock.timers.tick(500);
        assert.equal(k.dir, 0);
        // On the globe Shift alone does nothing.
        k.store.set({ view: { mode: 'orbit' } });
        k.down('ShiftLeft'); mock.timers.tick(500);
        assert.equal(k.dir, 0);
        k.end();
    } finally {
        mock.timers.reset();
    }
});

test('Page Up and Page Down do the same, except inside a panel, which they scroll', async () => {
    const k = await rig();
    k.down('PageUp');
    assert.equal(k.dir, 1);
    k.down('PageDown');
    assert.equal(k.dir, -1, 'the newest key wins');
    k.up('PageUp');
    assert.equal(k.dir, -1);
    k.up('PageDown');
    assert.equal(k.dir, 0);
    const e = k.down('PageDown', { target: inside('.panel') });
    assert.equal(k.dir, 0);
    assert.equal(e.defaultPrevented, false);
    k.end();
});

test('a blur, a hidden tab and a dialog let go; a focused button and an open dialog keep their Space', async () => {
    const k = await rig();
    for (const [type, e] of [['blur', {}], ['visibilitychange', {}], ['focusin', { target: inside('[aria-modal="true"]') }]]) {
        k.down('Space');
        assert.equal(k.dir, 1);
        k.on[type](e);
        assert.equal(k.dir, 0, type);
        k.up('Space');
    }
    k.down('Space');
    k.on.focusin({ target: inside() });
    assert.equal(k.dir, 1, 'focus elsewhere does not');
    k.up('Space');
    k.down('Space', { target: inside('button') });
    assert.equal(k.dir, 0);
    assert.deepEqual(k.calls, []);
    k.down('Space', { target: inside('[aria-modal="true"]') });
    assert.equal(k.dir, 0);
    assert.deepEqual(k.calls, ['toggle']);
    // A button the mouse pressed (the Sky switch) stays focused, but Space rises; one reached with Tab keeps it.
    k.on.pointerdown({});
    k.down('Space', { target: inside('button') });
    assert.equal(k.dir, 1);
    k.up('Space');
    k.down('Tab');
    k.down('Space', { target: inside('button') });
    assert.equal(k.dir, 0);
    k.on.pointerdown({});
    k.down('Space', { target: inside('button', '[aria-modal="true"]') });
    assert.equal(k.dir, 0, 'a dialog’s button keeps it either way');
    for (const ui of [{ help: true }, { help: false, palette: true }]) {
        k.store.set({ ui });
        k.down('Space');
        assert.equal(k.dir, 0);
    }
    k.end();
});

test('Esc gives up a dialog that is still on its way, before anything else it does', async () => {
    const k = await rig({ selection: 'mars' });
    let waiting = true;
    k.ui.forget = () => { const was = waiting; waiting = false; return was; };
    k.down('Escape');
    assert.deepEqual(k.calls, []);
    k.down('Escape');
    assert.deepEqual(k.calls, ['select']);
    k.end();
});

test('W goes a step ahead, once a press; Esc first calls off the one that is about to begin', async () => {
    const k = await rig({ ui: { cinema: true }, selection: 'mars' });
    k.down('KeyW');
    k.down('KeyW', { repeat: true });
    k.down('KeyW', { shiftKey: true });
    assert.deepEqual(k.calls, ['walkAhead']);
    k.ui.going = true;
    k.down('Escape');
    assert.deepEqual(k.calls, ['walkAhead'], 'neither the interface nor the selection');
    k.down('Escape');
    assert.deepEqual(k.calls, ['walkAhead', 'toggleCinema']);
    k.end();
});

test('W does nothing behind an open menu, which Esc would close first', async () => {
    const k = await rig();
    let open = true;
    globalThis.document = { querySelector: (q) => (q === '.popover:not([hidden])' && open ? {} : null) };
    try {
        k.down('KeyW');
        assert.deepEqual(k.calls, []);
        open = false;
        k.down('KeyW');
        assert.deepEqual(k.calls, ['walkAhead']);
    } finally { delete globalThis.document; k.end(); }
});

test('Help and the README list the keys', async () => {
    const { SHORTCUTS } = await import('../js/ui/help.js');
    const rows = SHORTCUTS.flatMap((g) => g.rows);
    const row = (k) => rows.filter(([keys]) => keys.split('|').includes(k));
    assert.match(row('P')[0][1], /^Play \/ pause/);
    assert.ok(row('Space').some(([, d]) => /rise/.test(d)) && row('PageUp').length === 1);
    assert.match(row('Shift')[0][1], /sink/);
    assert.match(row('W')[0][1], /^Sky view: go 15 m/);
    const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    assert.match(readme, /^\| <kbd>P<\/kbd> or <kbd>Space<\/kbd> \| Play \/ pause/m);
    assert.match(readme, /<kbd>Space<\/kbd> · <kbd>Shift<\/kbd>[^|]*\| Sky view: hold to rise/);
    assert.match(readme, /<kbd>W<\/kbd> \| Sky view: go there · go 15 m the way you look/);
});
