// Every module of the app is valid JavaScript. Most that draw are imported by no test, and nothing else here would notice: when two
// branches had each added the same import, all tests passed and the street did not start ("Identifier … has already been declared").
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PARSE = `
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
let n = 0;
for (const f of fs.readdirSync(process.argv[1], { recursive: true })) {
    if (!String(f).endsWith('.js')) continue;
    n++;
    try { new vm.SourceTextModule(fs.readFileSync(path.join(process.argv[1], String(f)), 'utf8')); } catch (err) { console.log(f + ': ' + err.message); }
}
console.log(n);`;

test('every module under js/ parses', () => {
    const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-vm-modules', '-e', PARSE, fileURLToPath(new URL('../js', import.meta.url))], { encoding: 'utf8' });
    const lines = r.stdout.trim().split('\n'), n = Number(lines.pop());
    assert.equal(r.status, 0, r.stderr);
    assert.ok(n > 150, `${n} modules read`);
    assert.deepEqual(lines, []);
});
