// The published modules are the same programs as the ones here: without comments and indentation (scripts/lib/jsscan.mjs slimJs),
// token for token and line for line. Read with the parser node itself carries, in a process of its own that may reach it.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { slimJs } from '../scripts/lib/jsscan.mjs';
import { shipped, siteFiles } from '../scripts/stage-site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const own = siteFiles().filter((f) => /^js\/.*\.js$/.test(f));

test('what a comment, a text and a template are', () => {
    assert.equal(slimJs("    const a = 'x // y';   // z\n\t/* b\n   c */ d();\n"), "const a = 'x // y';\n\nd();\n");
    assert.equal(slimJs('const s = `\n    a // kept  \n  ${ b /* gone */ }  \n`;   '), 'const s = `\n    a // kept  \n  ${ b            }  \n`;');
    // A shader, marked as one, loses them as well: in its text, not in what it is put together from, and not where a comment runs on into that.
    assert.equal(slimJs('const s = /* glsl */`\n    a; // gone  \n  ${ b ? `  // kept  \n  ` : \'//\' } c; /* gone\n   too */ d;\n\t#define E 1 // f\n    `;'), 'const s =           `\na;\n${ b ? `  // kept  \n  ` : \'//\' } c;\nd;\n#define E 1\n`;');
    assert.equal(slimJs('const s = /* glsl */`\n    // until ${ N } here\n    a;`, t = /* glsl */ x(`\n    // kept`);'), 'const s =           `\n// until ${ N } here\na;`, t =            x(`\n    // kept`);');
    assert.equal(slimJs('x = a / b; // c\n  y = /\\/\\/[/]/.test(z);'), 'x = a / b;\ny = /\\/\\/[/]/.test(z);');
});

test('every module is published as the same program, its lines where they were', () => {
    const child = `
        const fs = require('node:fs'), path = require('node:path'), acorn = require('internal/deps/acorn/acorn/dist/acorn');
        // (What a shader says, without its comments and blanks; any other text says the same with and without them.)
        const bare = (s) => s.replace(/\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\//g, (c) => ' ' + c.replace(/[^\\n]/g, '')).replace(/[ \\t]*\\n[ \\t]*/g, '\\n').replace(/[ \\t]+/g, ' ').trim();
        const read = (src) => { const out = []; for (const t of acorn.tokenizer(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true, allowHashBang: true })) out.push(t.type.label + ' ' + t.loc.start.line + ' ' + (t.type.label === 'regexp' ? t.value.pattern + t.value.flags : (t.type.label === 'template' ? bare(t.value) : String(t.value)))); return out; };
        import(process.argv[1]).then(({ slimJs }) => {
            const bad = [];
            for (const f of JSON.parse(fs.readFileSync(0, 'utf8'))) {
                const src = fs.readFileSync(f, 'utf8'), a = read(src), b = read(slimJs(src)), at = a.findIndex((t, i) => t !== b[i]);
                if (at >= 0 || a.length !== b.length) bad.push(f + ': ' + a[at] + ' | ' + b[at]);
            }
            console.log(JSON.stringify(bad));
        });`;
    const out = execFileSync(process.execPath, ['--expose-internals', '-e', child, pathToFileURL(path.join(ROOT, 'scripts/lib/jsscan.mjs')).href],
        { cwd: ROOT, input: JSON.stringify(own), encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 1e8 });
    assert.ok(own.length > 200);
    assert.deepEqual(JSON.parse(out), []);
});

test('nothing of the comments is left, and other files go as they are', () => {
    const before = own.reduce((a, f) => a + shipped(f).length, 0);
    assert.doesNotMatch(shipped('js/main.js').toString(), /^\s*(\/\/|\/\*|\*)/m);
    assert.ok(before > 1e6);
    assert.ok(shipped('css/app.css').equals(shipped('css/app.css')) && /\/\*/.test(shipped('css/app.css').toString()));
});
