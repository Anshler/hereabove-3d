/**
 * Global keyboard shortcuts (SPEC F.3), matched on `e.code` so they follow
 * physical keys on any layout. Ignored while focus is in an input, textarea or
 * select (except Esc), and while Ctrl/Cmd is held (except Ctrl/Cmd+K), so
 * browser shortcuts keep working. Space on a focused button keeps its native
 * meaning. P plays and pauses everywhere, and Space does except where the eye can rise (store
 * canLift): there, held, Space and Page Up rise, Shift alone and Page Down sink, and W goes a step ahead. Arrow keys and +/− belong to the camera rig and are not handled here;
 * Backquote calls `actions.toggleDebug()` when the app provides it.
 *
 * Every change also flashes a short visual confirmation ("Beams off"). Esc, after the menus,
 * dialogs and tours that take it first: Search, Help, a dialog still on its way, a text field, a step about to begin, the hidden interface, the
 * newest mode chip (ui/modes.js exitTop), then the selection.
 *
 * @module ui/shortcuts
 */

import { BODIES } from '../astro/bodies.js';
import { LAYER_GROUPS } from './layer-list.js';
import { canLift } from '../core/store.js';
import { LIGHTS } from '../astro/light.js';
import { t, N_ } from '../core/i18n.js';

const LAYER_LABEL = Object.fromEntries(LAYER_GROUPS.flatMap((g) => g.items.map(([k, l]) => [k, l])));
const bound = new WeakMap();
/** Shift sinks once held this long alone: Shift+N, Shift+click and the like never move the eye. */
export const SHIFT_HOLD_MS = 120;
const STEP_LABEL = { hour: N_('1 hour'), day: N_('1 day'), siderealDay: N_('1 sidereal day') };

/** True when the event target is a text-entry control. */
function isTyping(el) {
    if (!el || !(el instanceof Element)) return false;
    if (/** @type {HTMLElement} */ (el).isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag !== 'INPUT') return false;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(type);
}

/**
 * Installs the keydown handler.
 * @param {any} ctx UiCtx (with `ctx.ui`)
 * @returns {() => void} off
 */
export function bindShortcuts(ctx) {
    const { store, clock, ui } = ctx;
    // Idempotent per store: a second binding (e.g. by the app) is a no-op.
    if (bound.has(store)) return () => {};
    const flash = (text) => ui?.flash?.(text);
    const act = (name, ...args) => (ui?.act ? ui.act(name, ...args) : ctx.actions?.[name]?.(...args));

    function toggleLayer(key) {
        const on = !store.get().layers?.[key];
        const layer = LAYER_LABEL[key] ? t(LAYER_LABEL[key]) : key;
        const text = on ? t('{layer} on', { layer }) : t('{layer} off', { layer });
        // actions.toggleLayer announces the change itself; announce only on the fallback path.
        if (typeof ctx.actions?.toggleLayer === 'function') act('toggleLayer', key, on);
        else { store.set({ layers: { ...store.get().layers, [key]: on } }); ctx.bus?.emit?.('announce', text); }
        flash(text);
    }
    const rateText = () => (ui?.fmt ? ui.fmt('fmtRate', clock.rate) : String(clock.rate));

    function onEscape(e) {
        const st = store.get();
        if (st.ui?.palette) { ui?.closePalette?.(); e.preventDefault(); return; }
        if (st.ui?.help) { ui?.toggleHelp?.(false); e.preventDefault(); return; }
        if (ui?.forget?.()) { e.preventDefault(); return; }       // a dialog on its way
        if (isTyping(e.target)) { /** @type {HTMLElement} */ (e.target).blur(); return; }
        if (act('stayHere') === true) { e.preventDefault(); return; }
        if (st.ui?.cinema) { act('toggleCinema'); e.preventDefault(); return; }
        if (ui?.closeTip?.()) { e.preventDefault(); return; }
        if (ui?.modes?.exitTop()) { e.preventDefault(); return; }
        if (st.selection) { act('select', null); e.preventDefault(); }
    }

    // ---- the eye's height, while a key is held
    let held = '';        // 'Shift', 'Space', 'PageUp' or 'PageDown': the newest one
    let shiftTimer = 0;
    // The last press was a pointer's: a button it left focused (the Sky switch, say) does not keep Space.
    let pressed = false;
    const isShift = (e) => e.key === 'Shift';
    const hold = (key, dir) => { held = act('lift', dir) ? key : ''; };
    function letGo() {
        clearTimeout(shiftTimer);
        shiftTimer = 0;
        held = '';
        act('lift', 0);
    }
    /** A key or a press beside Shift: a chord, not a hold. */
    function dropShift() {
        if (shiftTimer || held === 'Shift') letGo();
    }
    const onPress = () => { pressed = true; dropShift(); };
    function onKeyUp(e) {
        if (isShift(e) ? !shiftTimer && held !== 'Shift' : !held || e.code !== held) return;
        e.preventDefault();   // that focused button's click
        letGo();
    }
    const inDialog = (el) => !!el?.closest?.('[aria-modal="true"]');
    // A dialog takes the focus as it opens.
    const onFocus = (e) => { if ((held || shiftTimer) && inDialog(e.target)) letGo(); };

    /** @param {KeyboardEvent} e */
    function onKey(e) {
        if (!isShift(e)) dropShift();
        if (/^(Tab|Arrow|Home|End)/.test(e.code) || e.target?.closest?.('[role="menu"]')) pressed = false;
        if (e.defaultPrevented || e.isComposing) return;
        if (e.key === 'Escape') { onEscape(e); return; }
        if (isTyping(e.target)) return;
        const st = store.get();
        const mod = e.ctrlKey || e.metaKey;
        if (mod && !e.altKey && e.code === 'KeyK') { e.preventDefault(); ui?.openPalette?.(); return; }
        if (mod) return;
        // Help works even over other dialogs.
        if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) { e.preventDefault(); ui?.toggleHelp?.(); return; }
        if (st.ui?.palette || st.ui?.help) return;
        const target = /** @type {Element} */ (e.target);
        const onControl = !!target?.closest?.('button, a[href], [role="switch"], [role="tab"], [role="slider"], [role="option"], [role="radio"], summary');
        const lifts = canLift(st) && !e.altKey && !inDialog(target);
        if ((e.code === 'Space' || e.code === 'Enter') && onControl && !(lifts && pressed && e.code === 'Space')) return;
        if (lifts) {
            if (isShift(e)) {
                if (!e.repeat && !held && !shiftTimer) shiftTimer = setTimeout(() => { shiftTimer = 0; hold('Shift', -1); }, SHIFT_HOLD_MS);
                return;
            }
            // (Focus in a panel: Page Up and Page Down scroll it.)
            if (e.code === 'Space' || (/^Page(Up|Down)$/.test(e.code) && !target?.closest?.('.panel, .sheet, [role="menu"]'))) {
                e.preventDefault();
                if (!e.repeat) hold(e.code, e.code === 'PageDown' ? -1 : 1);
                return;
            }
        }
        // Arrow keys inside composite widgets are theirs.
        if (e.code.startsWith('Arrow') || (e.code === 'Home' && onControl)) return;

        let handled = true;
        const code = e.code;
        if (code === 'Space' || code === 'KeyP') {
            // Once per press: held, it would flicker.
            if (!e.repeat) {
                clock.toggle();
                flash(clock.playing ? t('Playing') : t('Paused'));
            }
        } else if (code === 'BracketLeft') {
            clock.slower(); flash(t('Speed {rate}', { rate: rateText() }));
        } else if (code === 'BracketRight') {
            clock.faster(); flash(t('Speed {rate}', { rate: rateText() }));
        } else if (code === 'KeyR' && !e.shiftKey) {
            clock.reverse(); flash(clock.rate < 0 ? t('Time runs backward') : t('Time runs forward'));
        } else if (code === 'Comma' || code === 'Period') {
            const kind = e.altKey ? 'siderealDay' : e.shiftKey ? 'day' : 'hour';
            const n = code === 'Comma' ? -1 : 1;
            clock.step(kind, n);
            flash(`${n < 0 ? '−' : '+'}${t(STEP_LABEL[kind])}`);
        } else if (code === 'KeyN' && e.shiftKey) {
            // Before plain N (goLive), which would otherwise take Shift+N too.
            flash(act('setNightVision') ? t('Night vision on') : t('Night vision off'));
        } else if (code === 'KeyN') {
            clock.goLive(); flash(t('Live'));
        } else if (/^(Digit|Numpad)[1-9]$/.test(code) && !e.shiftKey && !e.altKey) {
            const b = BODIES[Number(code.slice(-1)) - 1];
            if (b) {
                if (st.selection === b.id) act('flyToBody', b.id);
                else act('select', b.id);
                flash(t(b.name));
            }
        } else if ((code === 'Digit0' || code === 'Numpad0') && !e.shiftKey) {
            act('select', null);
        } else if (code === 'KeyV') {
            act('cycleView');
            flash(store.get().view?.mode === 'sky' ? t('Sky view') : t('Globe view'));
        } else if (code === 'KeyL') {
            const on = !st.view?.earthLock;
            act('setEarthLock', on);
            flash(on ? t('Turning with the Earth') : t('Holding the view still'));
        } else if (code === 'KeyK') {
            const k = act('cycleTracking');
            const body = ui?.bodyName?.(store.get().selection);
            flash(k === 'body' ? (body ? t('Following {body}', { body }) : t('Following the selection')) : k === 'stars' ? t('Following the stars') : t('Not following'));
        } else if (code === 'KeyA' && !e.shiftKey && !e.altKey) {
            const on = act('setRuler');
            if (on) flash(t('Ruler: tap two things in the sky'));
            else if (st.ui?.ruler) flash(t('Ruler off'));
        } else if (code === 'KeyB') toggleLayer('beams');
        else if (code === 'KeyC') toggleLayer(e.shiftKey ? 'constellationNames' : 'constellations');
        else if (code === 'KeyM' && e.shiftKey) toggleLayer('milkyWay');
        else if (code === 'KeyM') {
            const on = act('toggleMap');
            flash(on ? t('World map') : t('Globe view'));
        }
        else if (code === 'KeyE') toggleLayer('ecliptic');
        else if (code === 'KeyG') toggleLayer('eqGrid');
        else if (code === 'KeyO') toggleLayer('footprint');
        else if (code === 'KeyT') toggleLayer('trails');
        else if (code === 'Slash') ui?.openPalette?.();
        else if (code === 'KeyS' && e.shiftKey) {
            if (st.view?.mode === 'sky') flash(act('setSound') ? t('Sound on') : t('Sound off'));
        } else if (code === 'KeyD') {
            const id = st.view?.mode === 'sky' && st.host?.id === 'earth' ? act('goToLight') : null;
            if (id) { flash(t(LIGHTS.find((l) => l.id === id).name)); ui?.emit?.('light'); }
        } else if (code === 'KeyW' && !e.shiftKey && !e.altKey) {
            // (Held, it goes once: one step at a time. Not behind an open menu: that is about the spot one stands on, and Esc would close it and not call the step off.)
            if (!e.repeat && !globalThis.document?.querySelector?.('.popover:not([hidden])') && act('walkAhead') === 'no') flash(t('No open ground that way.'));
        } else if (code === 'KeyS') ui?.share ? ui.share() : act('share');
        else if (code === 'KeyF') act('toggleFullscreen');
        else if (code === 'KeyH') act('toggleCinema');
        else if (code === 'Home') act('resetCamera');
        else if (code === 'Backquote' && typeof ctx.actions?.toggleDebug === 'function') act('toggleDebug');
        else handled = false;
        if (handled) e.preventDefault();
    }

    // (visibilitychange bubbles from the document.)
    const binds = [['keyup', onKeyUp], ['blur', letGo], ['visibilitychange', letGo], ['pointerdown', onPress, true], ['focusin', onFocus], ['keydown', onKey]];
    for (const [type, fn, capture] of binds) window.addEventListener(type, fn, capture);
    bound.set(store, true);
    return () => {
        letGo();
        for (const [type, fn, capture] of binds) window.removeEventListener(type, fn, capture);
        bound.delete(store);
    };
}
