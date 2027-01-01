// Every name a module uses is declared in it, imported, or a browser's: a constant that moved to another file while one use of it stayed
// behind throws only when somebody gets there. Read with the parser node itself carries, in a process of its own that may reach it.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { siteFiles } from '../scripts/stage-site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CHILD = `
    const fs = require('node:fs'), acorn = require('internal/deps/acorn/acorn/dist/acorn'), walk = require('internal/deps/acorn/acorn-walk/dist/walk');
    const globals = new Set(('Object Array String Number Boolean Symbol BigInt Math JSON Date RegExp Error TypeError RangeError SyntaxError AggregateError Promise Proxy Reflect Map Set WeakMap WeakSet WeakRef FinalizationRegistry '
        + 'Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array BigInt64Array BigUint64Array ArrayBuffer SharedArrayBuffer DataView Atomics Intl globalThis undefined NaN Infinity '
        + 'parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI arguments window document navigator location history screen self performance console localStorage sessionStorage indexedDB caches crypto '
        + 'setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame requestIdleCallback cancelIdleCallback queueMicrotask structuredClone fetch matchMedia getComputedStyle postMessage addEventListener removeEventListener '
        + 'URL URLSearchParams Blob File FileReader FormData Headers Request Response AbortController AbortSignal DOMException Event CustomEvent EventTarget MessageChannel MessagePort Worker Image ImageBitmap ImageData OffscreenCanvas createImageBitmap Path2D '
        + 'TextEncoder TextDecoder DecompressionStream CompressionStream ReadableStream WritableStream TransformStream HTMLElement HTMLCanvasElement HTMLInputElement HTMLScriptElement Element Node NodeFilter DOMParser MutationObserver ResizeObserver IntersectionObserver PerformanceObserver '
        + 'WebGL2RenderingContext WebGLRenderingContext AudioContext OfflineAudioContext MediaRecorder MediaStream VideoEncoder VideoFrame AudioBuffer DeviceOrientationEvent Notification PointerEvent KeyboardEvent MouseEvent WheelEvent ClipboardItem CSS process atob btoa close').split(' '));
    const bad = [];
    for (const f of JSON.parse(fs.readFileSync(0, 'utf8'))) {
        const src = fs.readFileSync(f, 'utf8'), ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true }), own = new Set(), used = [];
        const take = (p) => { if (!p) return; if (p.type === 'Identifier') own.add(p.name); else if (p.type === 'ObjectPattern') p.properties.forEach((q) => take(q.value ?? q.argument)); else if (p.type === 'ArrayPattern') p.elements.forEach(take); else if (p.type === 'AssignmentPattern') take(p.left); else if (p.type === 'RestElement') take(p.argument); };
        const fn = (n) => { take(n.id); n.params.forEach(take); };
        walk.full(ast, (n) => {
            if (n.type === 'VariableDeclarator') take(n.id); else if (/Function/.test(n.type)) fn(n); else if (/^Class/.test(n.type)) take(n.id); else if (n.type === 'CatchClause') take(n.param);
            else if (n.type === 'ExportAllDeclaration') { if (n.exported) own.add(n.exported.name); } else if (/^Import.*Specifier$/.test(n.type)) own.add(n.local.name); else if (n.type === 'Identifier') used.push(n); else if (n.type === 'AssignmentExpression') walk.full(n.left, (q) => { if (q.type === 'Identifier') used.push(q); });
        });
        // (acorn-walk calls an Identifier only where a value is read or written: not a property's name, nor a key.)
        for (const n of used) if (!own.has(n.name) && !globals.has(n.name)) bad.push(f + ':' + n.loc.start.line + ' ' + n.name);
    }
    console.log(JSON.stringify([...new Set(bad)]));`;
const undeclared = (files) => JSON.parse(execFileSync(process.execPath, ['--expose-internals', '-e', CHILD], { cwd: ROOT, input: JSON.stringify(files), encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 1e8 }));

test('no module uses a name that is not there', () => {
    const files = siteFiles().filter((f) => /^js\/.*\.js$/.test(f));
    assert.ok(files.length > 200);
    assert.deepEqual(undeclared(files), []);
});
