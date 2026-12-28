import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');

test('the height pad, the weather and the credit take touches themselves, and between them lies the ground one walks on', () => {
    assert.match(css, /\n\.lift \{[^}]*pointer-events: none;/);
    assert.match(css, /\n\.lift > \* \{ pointer-events: auto; \}/);
    // (Once the hours stood on their own over the ground and touches went through them: now they are the time bar's.)
    const bar = fs.readFileSync(new URL('../js/ui/timebar.js', import.meta.url), 'utf8');
    assert.match(bar, /root\.append\(rowMain, lights\.el, scrub\)/);
    assert.match(css, /body\.is-coarse \.tb-light::after \{[^}]*inset: -10px/, 'as tall as a finger needs');
});

test('a phone on its side: notes in one line, and the panel leaves the height control its corner', () => {
    const side = css.slice(css.indexOf('A phone on its side'));
    assert.match(side, /\.mode \{ flex-wrap: nowrap; \}/);
    assert.match(side, /\.status-stack:has\(> \.mode:not\(\.mode--note\)\) > \.mode--note \{ display: none; \}/);
    assert.match(side, /--sheet-w: min\(530px, calc\(100vw - 180px/);
});
