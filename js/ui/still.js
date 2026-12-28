/**
 * An interface that steps back: while nobody touches it, everything but the film caption (ui/film-caption.js), the
 * map credit and messages fades out, and any movement brings it back at once. It waits while somebody is busy with
 * it: a control with the keyboard's focus, an open menu, dialog, tour or tool, a drag, the pointer resting on a panel.
 * Only opacity and pointer events change (css .is-still), so a screen reader notices nothing. State: `ui.still`;
 * the switch is display.fade. A tap that only wakes it is no tap on the globe (`ui.wokeAt`), and one that only shuts
 * a menu does not send anybody down the street (`ui.shutAt`).
 *
 * @module ui/still
 */
import { on } from './dom.js';

/** Wait before stepping back (ms): in the sky view, there with an open panel, on touch, on the globe, on a trip. */
export const WAIT = Object.freeze({ trip: 500, sky: 5000, touch: 8000, globe: 12000, reading: 20000 });

/**
 * How long to wait here, or 0 for never. Pure.
 * @param {any} st the store's state @param {{panelOpen:boolean, layout:string}} o
 */
export function stillWait(st, { panelOpen, layout }) {
    const u = st.ui ?? {};
    if (st.display?.fade === false || layout === 'text' || st.status?.webgl === false || st.status?.phase !== 'ready' || st.status?.introPlaying) return 0;
    if (u.cinema || u.help || u.palette || u.tour || u.ruler || u.aim || u.expose || (layout === 'mobile' && u.sheet !== 'peek')) return 0;
    if (u.trip) return WAIT.trip;
    if (st.view?.mode !== 'sky') return WAIT.globe;
    return panelOpen ? WAIT.reading : st.status?.coarse ? WAIT.touch : WAIT.sky;
}

/**
 * @param {HTMLElement} root #ui-root
 * @param {any} ctx UiCtx
 * @returns {{destroy(): void}}
 */
export function mountStill(root, ctx) {
    const { store, ui } = ctx;
    let timer = 0, still = false, held = 0, over = null, x = -1, y = -1, until = 0, tabbed = false;
    const set = (v) => {
        if (v === still) return;
        still = v;
        root.classList.toggle('is-still', v);
        document.body.classList.toggle('is-still', v);
        store.set({ ui: { ...store.get().ui, still: v } }, 'still');
    };
    /** Somebody is busy with the interface. (A mouse leaves its focus behind, and the next key would make it look like the keyboard's: only who came by Tab counts, and a field.) */
    function busy() {
        const a = document.activeElement;
        if (a && a !== document.body && a.id !== 'scene' && a.matches?.(`${tabbed ? ':focus-visible, ' : ''}input:not([type=checkbox], [type=radio], [type=range]), select, textarea`)) return true;
        if (held || ui.scrubbing || performance.now() < until) return true;
        if (!store.get().ui.trip && over?.getClientRects?.().length && over.closest('.panel, .sheet, .timebar, .viewbar, .lift, .tip, .toasts, .popover')) return true;
        return !!root.querySelector('.popover:not([hidden]), .modal-layer.is-open, [role=dialog][aria-modal=true]:not([hidden] *, [hidden])');
    }
    function arm() {
        clearTimeout(timer);
        const ms = stillWait(store.get(), { panelOpen: ui.layout === 'desktop' && !root.classList.contains('has-rail'), layout: ui.layout });
        if (!ms) { set(false); return; }
        if (!still) timer = setTimeout(() => (busy() ? arm() : set(true)), ms);
    }
    function wake() { set(false); arm(); }
    // (A page that moves under a resting pointer sends moves too: only a real one counts.)
    const move = (e) => {
        over = /** @type {any} */ (e.target);
        if (Math.abs(e.clientX - x) + Math.abs(e.clientY - y) < 3) return;
        x = e.clientX; y = e.clientY;
        wake();
    };
    const opts = { capture: true, passive: true };
    const offs = [
        on(window, 'pointermove', move, opts), on(window, 'wheel', wake, opts), on(window, 'keydown', (e) => { if (e.key === 'Tab') tabbed = true; wake(); }, opts), on(window, 'keyup', wake, opts), on(window, 'focusin', wake, opts),
        on(window, 'pointerdown', (e) => { tabbed = false; if (still) ui.wokeAt = performance.now(); if (document.querySelector('.popover:not([hidden])')) ui.shutAt = performance.now(); held += 1; over = e.pointerType === 'touch' ? null : e.target; x = e.clientX; y = e.clientY; wake(); }, opts),
        ...['pointerup', 'pointercancel'].map((k) => on(window, k, (e) => { held = Math.max(0, held - 1); if (e.pointerType === 'touch') over = null; wake(); }, opts)),
        on(window, 'blur', () => { held = 0; }), on(document.documentElement, 'pointerleave', () => { over = null; }),
        store.subscribe((s) => `${s.view?.mode}|${s.display?.fade}|${s.status?.phase}|${s.status?.introPlaying}|${s.status?.webgl}|${!!s.ui?.tour}|${s.ui?.cinema}|${s.ui?.sheet}|${s.ui?.palette}|${s.ui?.help}|${s.ui?.trip}`, arm),
        ui.on('layout', arm),
    ];
    /** Keeps the interface up for `ms` (a tip to read), or no longer (0). */
    ui.stayUp = (ms) => { until = performance.now() + ms; if (ms) wake(); };
    arm();
    return { destroy() { clearTimeout(timer); offs.forEach((off) => off()); set(false); } };
}
