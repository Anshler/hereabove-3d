// Several dialogs at once (js/ui/dom.js trapFocus, js/ui/lazy.js): one opened over another lies on top wherever it stands in the
// page, only its focus trap acts (two pulled the focus to and fro until the stack ran out), and of those whose code is still on
// its way only the one asked for last opens, unless Esc was pressed or another dialog opened meanwhile.
import test from 'node:test';
import assert from 'node:assert/strict';

/** The little of a page that a focus trap touches. */
const listeners = { keydown: new Set(), focusin: new Set() };
const doc = globalThis.document = /** @type {any} */ ({
    activeElement: null,
    addEventListener: (type, fn) => listeners[type].add(fn),
    removeEventListener: (type, fn) => listeners[type].delete(fn),
});
globalThis.requestAnimationFrame = (fn) => { fn(0); return 0; };
function button(name, parent = null) {
    return { name, parent, isConnected: true, closest(q) { return q === '.modal-layer' ? this.parent?.layer ?? null : null; }, getAttribute: () => null, getClientRects: () => [1],
        focus() { if (doc.activeElement === this) return; doc.activeElement = this; for (const fn of [...listeners.focusin]) fn({ target: this }); } };
}
/** A dialog in its layer, with two buttons; `layer: null` is the phone's sheet. */
function dialog(name, modal = true) {
    const el = { name, layer: modal ? { style: { zIndex: '' } } : null, isConnected: true, kids: [], contains(n) { return n === this || this.kids.includes(n); },
        closest(q) { return q === '.modal-layer' ? this.layer : null; }, hasAttribute: () => true, querySelectorAll() { return this.kids; }, focus() {} };
    el.kids = [button(`${name}1`, el), button(`${name}2`, el)];
    return el;
}
const press = (key, shiftKey = false) => { let stopped = false; for (const fn of [...listeners.keydown]) fn({ key, shiftKey, preventDefault() { stopped = true; } }); return stopped; };

const { trapFocus } = await import('../js/ui/dom.js');
const { lazyPart, forget, SAY_AFTER_MS } = await import('../js/ui/lazy.js');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('one dialog over another: the newer is on top and has the focus, the older one gets it back', () => {
    const page = button('page'), a = dialog('a'), b = dialog('b');
    page.focus();
    const shutA = trapFocus(a);
    a.kids[1].focus();
    const shutB = trapFocus(b);
    assert.equal(doc.activeElement.name, 'b1');
    assert.ok(Number(b.layer.style.zIndex) > Number(a.layer.style.zIndex) && a.layer.style.zIndex === '40');
    page.focus();
    assert.equal(doc.activeElement.name, 'b1', 'pulled back into the newer one, once');
    b.kids[1].focus();
    assert.equal(press('Tab'), true);
    assert.equal(doc.activeElement.name, 'b1', 'Tab goes round in it');
    shutB();
    assert.equal(doc.activeElement.name, 'a2');
    assert.equal(b.layer.style.zIndex, '');
    page.focus();
    assert.equal(doc.activeElement.name, 'a1', 'the older one holds it again');
    shutA();
    assert.equal(doc.activeElement.name, 'page');
    assert.equal(listeners.focusin.size, 0);
});

test('closed from under a newer one, a dialog hands on where the focus came from', () => {
    const page = button('page'), a = dialog('a'), b = dialog('b');
    page.focus();
    const shutA = trapFocus(a), shutB = trapFocus(b);
    shutA();
    assert.equal(doc.activeElement.name, 'b1');
    shutB();
    assert.equal(doc.activeElement.name, 'page');
});

test('over the phone’s sheet a dialog keeps the focus too', () => {
    const sheet = dialog('sheet', false), a = dialog('a');
    const lower = trapFocus(sheet, { restore: false }), shut = trapFocus(a);
    assert.equal(doc.activeElement.name, 'a1');
    assert.equal(a.layer.style.zIndex, '40');
    shut();
    assert.equal(doc.activeElement.name, 'sheet1');
    lower();
});

/** Parts whose files come when told. */
function parts(...names) {
    const said = [], opened = [], files = {}, asks = {};
    for (const name of names) {
        const part = lazyPart(() => new Promise((ok, no) => { files[name] = { ok: () => ok({}), no: () => no(new Error('404')) }; }), { bus: { emit: (_, p) => said.push(p) }, name, lateMs: 400 });
        asks[name] = () => part.use(() => opened.push(name));
    }
    return { said, opened, files, asks };
}

test('of several on their way only the one asked for last opens, whichever comes first', async () => {
    const k = parts('card', 'video'), card = k.asks.card(), video = k.asks.video();
    await tick();
    k.files.card.ok();
    await card;
    assert.deepEqual(k.opened, []);
    k.files.video.ok();
    await video;
    assert.deepEqual(k.opened, ['video']);
    k.asks.card();
    assert.deepEqual(k.opened, ['video', 'card'], 'here by now, it opens at once');
});

test('one that is here opens instead of one still on its way', async () => {
    const k = parts('card', 'video'), video = k.asks.video();
    await tick();
    k.files.video.ok();
    await video;
    const card = k.asks.card();
    await tick();
    k.asks.video();
    k.files.card.ok();
    await card;
    assert.deepEqual(k.opened, ['video', 'video']);
});

test('another dialog opened meanwhile, or Esc: what was on its way stays shut and says nothing more', async (t) => {
    t.mock.method(console, 'error', () => {});
    const k = parts('card', 'help'), card = k.asks.card();
    await tick();
    const shut = trapFocus(dialog('search'));
    assert.equal(forget(), false, 'Esc is the open dialog’s');
    k.files.card.ok();
    await card;
    shut();
    const help = k.asks.help();
    await tick();
    assert.equal(forget(), true);
    assert.equal(forget(), false);
    k.files.help.no();
    await help;
    await tick(SAY_AFTER_MS + 30);
    assert.deepEqual([k.opened, k.said], [[], []]);
});

test('a file that stalls is told of like one that failed, and does not open out of the blue', async (t) => {
    t.mock.method(console, 'error', () => {});
    const k = parts('card'), card = k.asks.card();
    await card;
    assert.deepEqual(k.said.map((s) => [s.kind, !!s.onAction]), [['info', false], ['warn', true]]);
    k.files.card.ok();
    await tick();
    assert.deepEqual(k.opened, []);
    await k.said[1].onAction();
    assert.deepEqual(k.opened, ['card']);
});
