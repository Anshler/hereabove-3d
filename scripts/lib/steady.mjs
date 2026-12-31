/**
 * Does the page keep more and more on the graphics card, or did something only arrive late? What comes behind the first picture (js/app/later.js) takes a machine without a graphics card up to a minute, and every part brings geometries and
 * textures of its own. So growth is excused as long as a part was still to come when it began, and once more after the last one (it may not have been drawn yet at a frame a second). Then the count has to stand still; a leak goes on growing.
 *
 * @param {{read:() => Promise<{geometries:number, textures:number, later?:number, error?:string}>, sleep:(ms:number) => Promise<void>, from:object[], gap?:number, most?:number}} o
 *   `from`: the readings there are, two at least; `gap`: from one to the next (ms); `most`: so many more are taken
 * @returns {Promise<{ok:boolean, judged:boolean, all:object[]}>} `judged`: false if parts were still arriving at the end
 */
export async function steady({ read, sleep, from, gap = 7000, most = 6 }) {
    const all = from.slice(), same = (a, b) => !a.error && !b.error && a.geometries === b.geometries && a.textures === b.textures;
    for (;;) {
        const [before, a, b] = [all.at(-3), all.at(-2), all.at(-1)];
        if (same(a, b)) return { ok: true, judged: true, all };
        const arriving = a.later > 0 || before?.later > 0;
        if (a.error || b.error || (!arriving && all.length > from.length)) return { ok: false, judged: true, all };
        if (all.length - from.length >= most) return { ok: b.later > 0, judged: false, all };
        await sleep(gap);
        all.push(await read());
    }
}
