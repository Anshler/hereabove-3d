/**
 * What kind of quarter a house stands in, and how people build and live there. The map says it: land use, how close, large and high
 * the houses about it are, the streets between them. Each country reads each quarter in its own way (LOOKS over geo/town.js REGIONS):
 * walls, roofs, wear, and the small signs that somebody lives there (geo/life.js). Everything goes by the map alone, smoothly:
 * windows about the house itself, lots from its own number (geo/anchor.js).
 *
 * Pure.
 * @module geo/quarters
 */
import { NOWHERE, gridOf, hash as lots } from './anchor.js';

/** What walls are made of: numbers the shaders know (shaders/scenery.glsl.js SKIN_CHUNK). */
export const SKIN = Object.freeze({
    stucco: 0, tile: 1, brick: 2, concrete: 3, boards: 4, sheet: 5, stone: 6, panel: 7,
    timber: 8, shingle: 9, rubble: 10, peeled: 11, shuttered: 12, azulejo: 13, rust: 14, adobe: 15, infill: 16, slabs: 17, logs: 18,
});
/** Roofs: a material (geo/town.js MAT) and, 64 higher in its parameter, its old or poor relation. */
const COVER = { tiles: [1, 0], moss: [1, 64], seam: [2, 0], tin: [2, 64], slate: [3, 0], thatch: [3, 64] };
/** Flat roofs: as laid (gravel, screed, sheet), bitumen, clay pavers, sedum, whitewash, earth. */
export const DECK = Object.freeze({ any: 0, tar: 1, clay: 2, green: 3, white: 4, earth: 5 });
export const OLD = 64;

/** Colours by name, three to four each, kin to one another. */
const TONES = {
    lime: 'efeade e6e1d3 dcd6c6', white: 'f5f3ed efece4 f8f6f2', cream: 'ecdfc2 e3d3b0 e9dcc0', sand: 'dccaa6 d2bd96 c9b28a', ochre: 'e2c48c d9b678 dfbb92', rose: 'dfb09a d69f89 e3c1a9', mint: 'd0dac6 c2cfbe d9dfcc', sky: 'c6d3d6 b5c5ca d3dcdb', grey: 'd3cfc5 c5c1b6 b9b5aa',
    terra: 'c97f5e d0966f b96f55', sun: 'd9ac62 dfbc7a cf9f5a', teal: 'a3bab4 94aca8 b3c4be',
    red: 'a3604b 955441 b06f55', dark: '6c4338 7d4a3b 5b4039 8f5a46', buff: 'b98f66 c7a57c b09070', ash: '8b8680 7d7a75 99918a', raw: 'a8634a b56e52 9b5843',
    oak: '7a6650 6b5946 8a7660', soot: '5f4e40 51443a 6d5a48', falu: '9b4536 a34f3d 8d3f32', honey: '8a6242 6f4c33 a27a52', conc: 'b7b3a8 a9a59a c4c0b5', zinc: 'a9b0b3 b9b8b0 98a3a7', iron: '8f8d86 9a9a94 84867f', brown: '7d5a48 8a6450 6f5142',
    pale: 'd2cec2 c5c0b3 d9d2c0', tint: 'd3c3a3 b9c0bb cdb49a', mud: 'b98a62 a97c57 c69a70', lias: 'd9cdb2 cdbf9f e2d8c3', granite: 'a39d92 948f86 b0a898', pink: 'd9a68a cf987c e0b79c',
    clay: 'a85a3f 98503a b56a48', old: '86523f 7a4a3a 8f5a46', ink: '48525f 3d4650 56616c', slate: '545a62 4a525a 61656a', tins: '8a5a48 7f8a8c 5f7f93 7d8a76', rust: '8a7a6c 7d5f50 968c80', paint: '5f7480 7a4a40 54655c 4c5356', straw: '8d7a58 7f7056',
};
const hex = (s) => [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
/** 'brick dark red | stucco lime' → [[material, its colours], …]: the first are the most usual. */
const parts = (s, names) => s.split('|').map((p) => { const [name, ...c] = p.trim().split(' '); return [names[name], c.flatMap((k) => TONES[k].split(' ').map(hex))]; });
/** What shows that somebody lives there: shares of houses (or of windows, balconies) that have it. */
const LIFE = { cloth: 0, dish: 0, sun: 0, grille: 0, box: 0, shade: 0, cage: 0, garage: 0, post: 0, rebar: 0, garden: 0, ad: 0, sale: 0.015, roll: 0, hoist: 0, chairs: 0 };
/** One layer of a look: walls of houses (h) and of what is larger (m, else h's), roofs (r), `life` in words, and whatever else REGIONS has. */
function layer({ h, m, r, d, life, ...rest }) {
    const out = rest;
    if (h) out.hw = parts(h, SKIN);
    if (m ?? h) out.mw = parts(m ?? h, SKIN);
    if (r) out.cover = parts(r, COVER).map(([[mat, old], c]) => [mat, c, old]);
    if (d) out.decks = d.split(' ').map((k) => DECK[k]);
    if (life) { const w = life.split(' '); out.life = Object.fromEntries(w.map((k, i) => [k, Number(w[i + 1])]).filter((_, i) => i % 2 === 0)); }
    return out;
}

export const QUARTERS = Object.freeze(['old', 'row', 'villa', 'slab', 'block', 'office', 'works', 'campus', 'village', 'farm']);
/** What each kind of quarter is like anywhere. */
const READ = {
    old: { life: 'chairs .5 cloth .12 ad .1' },
    row: { life: 'dish .15 cloth .12 ad .12 post .4' },
    villa: { life: 'garage .5 post .6 dish .1', signs: 0.05, blades: 0 },
    slab: { m: 'slabs pale | slabs pale tint', d: 'tar tar any', faces: [7, 7, 7, 2], roofed: 0, mansard: 0, unit: 0, balcony: 0.45, awnings: 0.05, signs: 0.1, blades: 0, wear: 2, life: 'dish .3 cloth .3 ad 0' },
    block: { life: 'dish .15 cloth .1 garden .1' },
    office: { m: 'concrete conc | stone lias | shuttered conc | panel zinc', d: 'any tar green', faces: [3, 3, 6, 4, 3], roofed: 0, mansard: 0, unit: 0, balcony: 0.08, awnings: 0.1, blades: 0.1, wear: 0, life: 'cloth 0 dish 0 garden .2 ad 0 rebar 0 cage 0' },
    works: { h: 'sheet zinc | brick red', m: 'sheet zinc pale | brick red | concrete conc | rust iron', r: 'seam zinc iron | tin rust', d: 'tar tar any', faces: [0, 6, 0, 3], roofed: 0, mansard: 0, unit: 0, balcony: 0, awnings: 0, signs: 0.12, blades: 0, chimneys: 0, wear: 2, life: 'garage .8 cloth 0 dish 0 sale .05 cage 0' },
    campus: { faces: [6, 3, 2, 6], unit: 0, awnings: 0, signs: 0.04, blades: 0, balcony: 0.1, d: 'any green tar', life: 'cloth 0 dish 0 ad 0 garage 0 rebar 0' },
    village: { signs: 0.06, blades: 0, life: 'garage .25 post .5 dish .15 sale .04' },
    farm: { signs: 0, blades: 0, wear: 2, life: 'garage .2 post .3 dish .15 sale .05' },
};
/** Whose ways a place goes by: name, south, north, west, east. The first box that holds it. */
const WHOSE = `vietnam 16.5 23.4 103 108.4,vietnam 8 16.5 105.05 109.6,philippines 4.5 19 117 127,canton 21.8 24.6 111.5 117.3,siam 7 23 97 107,malay -11 7.6 94 127,nepal 26.6 30.5 80.2 88.3,bengal 20.8 27 87.2 95,kerala 5 13.6 74 82,rajasthan 23.2 28.2 69 77.6,hindustan 13 35 66 88,
jiangnan 24.6 32.9 108 123,beifang 32.9 50.2 95 131,sahel 10.6 18 -17.6 38,guinea -14 10.6 -17.6 28.9,rift -21 15 28.9 51,nile 21 31.8 28.5 34.2,gulf 21 31 46 59.9,levant 29.4 36.8 34.2 43.5,anatolia 38.4 42.3 26 41.5,anatolia 36 38.4 28.4 43,caucasus 38.4 43.7 41.5 50.6,persia 25 40 43.5 63.5,steppe 36 51 50.6 87,
denmark 54.5 56.6 7.8 12.72,denmark 56.6 57.8 7.8 10.8,norway 57.8 71.4 4.4 11.7,norway 65.5 71.4 11.7 31,sweden 55.2 69.1 10.9 19.6,sweden 59.7 70.2 19.6 28.2,russia 50.2 78 31.6 180,russia 57.4 70.5 28.2 31.6,lowlands 49.6 53.7 2.6 7.1,sudeten 48.6 59.9 14.2 40.5,german 47.2 55.1 5.95 14.9,balkans 40.6 48.6 18.5 31,
portugal 36.9 42.2 -9.6 -6.7,andalusia 35.9 38.8 -7.5 -.6,castile 38.8 43.8 -9.4 3.4,brittany 47.3 48.95 -5.2 -1.6,eire 51.3 55.45 -10.8 -5.4,scotland 54.9 61 -8 -.6,yankee 38.4 47.6 -80.6 -66.8,pueblo 31 37.6 -114.9 -102.9,california 32.4 39 -124.5 -114.9,dixie 24.3 36.6 -98.5 -75,
mexico 14.3 32.6 -118 -88.9,antilles 7.5 24.2 -88.9 -59,pampa -56 -27.5 -76 -53.2,andes -27.5 12.6 -81.6 -62,brazil -34 5.4 -62 -34,queensland -29.2 -10 138 180,aotearoa -48 -34 166 179.5`.split(/,\s*/).map((s) => s.split(' ').map((v, i) => (i ? Number(v) : v)));
/** How each people builds: `all` its quarters and single ones; `as`: like another, but. Walls of houses (h) and of what is larger (m), roofs (r), flat ones (d). */
const LOOKS = {
    japan: { all: { h: 'stucco lime cream grey | boards oak | tile grey sand | sheet zinc', m: 'tile lime grey sand buff | stucco lime | shuttered conc', r: 'tiles ink | seam paint | moss ink | slate slate', life: 'cloth .55 dish .3 garden .12 post .6' },
        old: { h: 'boards soot oak | stucco cream sand | rust iron', r: 'moss ink | tiles ink | tin paint', pots: 0.75, wear: 2 }, row: { h: 'stucco lime cream grey | boards oak soot | sheet zinc | tile grey', pots: 0.55, wear: 2 }, slab: { m: 'slabs lime pale | concrete conc', balcony: 1, faces: [2, 2, 2, 7], signs: 0.03, life: 'cloth .7' }, village: { h: 'boards oak soot | stucco cream', r: 'moss ink | tiles ink old | tin paint', wear: 2 } },
    korea: { all: { h: 'brick red | stucco grey', m: 'stucco grey lime | brick red | tile grey', life: 'cloth .3 cage .12 garden .35 dish .2' }, slab: { m: 'slabs lime grey sky', wear: 0, balcony: 0.2 } },
    beifang: { all: { h: 'brick ash | brick red', m: 'stucco sand grey | brick red ash | tile cream', r: 'tiles slate | moss slate | tin paint', wear: 2, life: 'sun .5 cloth .2 grille .5' }, old: { h: 'brick ash', pitched: 0.95, kinds: 'g', faces: [2, 5, 2], roofed: 0.6 }, slab: { m: 'slabs pale tint | tile cream rose', life: 'cage .3 sun .5' } },
    jiangnan: { all: { h: 'stucco lime | tile grey pink | infill raw', m: 'tile cream grey rose | stucco lime sand | peeled lime', r: 'tiles ink | moss slate', wear: 2, life: 'cloth .5 cage .35 sun .4 grille .3' }, old: { h: 'peeled lime | boards soot', pitched: 0.95, kinds: 'g', roofed: 0.8 }, slab: { m: 'slabs lime tint | tile rose cream', life: 'cage .4 cloth .5 sun .3' } },
    canton: { all: { h: 'tile grey rose mint | stucco sand', m: 'tile grey rose mint cream | peeled grey rose mint', unit: 6, wear: 3, blades: 0.6, faces: [2, 2, 2, 7], life: 'cage .45 cloth .6 shade .3 garden .2' }, slab: { m: 'slabs lime rose mint', wear: 1, life: 'cloth .6' } },
    vietnam: { all: { unit: 4.6, h: 'stucco cream ochre mint sky | peeled ochre cream mint | tile mint grey', m: 'stucco cream ochre mint | peeled ochre mint | tile grey', r: 'tin tins | moss old | tiles clay', d: 'clay any any', wear: 2, kinds: 's', faces: [2, 2, 2, 5], life: 'shade .45 cage .3 cloth .4 garden .45 grille .5 chairs .5 sun .25' }, old: { pots: 0.7, blades: 0.35, faces: [2, 2, 5], awnings: 0.85, wear: 3 },
        villa: { h: 'stucco ochre cream | peeled ochre', faces: [5, 2], r: 'moss old | tiles clay', pitched: 0.8, unit: 0 }, slab: { m: 'concrete conc | peeled ochre sand', wear: 3, life: 'cage .7 cloth .6' }, village: { h: 'stucco cream ochre sky | boards oak | rust iron | infill raw', r: 'tin tins | moss old | thatch straw', pitched: 0.8, unit: 0 } },
    siam: { all: { unit: 4.5, h: 'stucco cream grey sky | boards oak | rust iron', m: 'stucco grey cream mint | peeled grey | tile sky', r: 'tin tins | tiles clay', wear: 2, life: 'shade .5 cage .2 grille .4 cloth .3 garden .3 dish .4' }, village: { h: 'boards oak honey | stucco cream', pitched: 0.95, unit: 0 } },
    malay: { all: { unit: 5.5, h: 'stucco lime cream mint | peeled cream | rust iron', m: 'stucco cream ochre sky | peeled sand', r: 'tiles clay | moss old | tin rust', kinds: 'hhg', pitched: 0.9, deg: 28, wear: 2, life: 'shade .3 grille .5 dish .4 cloth .3' } },
    philippines: { all: { h: 'concrete conc | stucco cream sky | rust iron', m: 'stucco sand mint rose | concrete conc | infill conc', r: 'tin tins rust', pitched: 0.85, wear: 3, life: 'cage .4 grille .8 cloth .45 rebar .25' } },
    bengal: { all: { unit: 0, h: 'peeled cream mint rose | infill raw | rust iron', m: 'peeled cream mint rose | infill raw | stucco sand sky', faces: [2, 2, 7, 2, 6], pitched: 0.1, wear: 3, balcony: 0.9, signs: 0.4, life: 'shade .85 grille .9 rebar .6 cloth .55 garden .35 dish .15' }, village: { h: 'rust iron | adobe mud', pitched: 0.95, r: 'tin iron rust | thatch straw' } },
    kerala: { all: { h: 'stucco lime cream mint | peeled cream | rubble terra', m: 'stucco cream sand mint | peeled sand', r: 'moss old | tiles clay', kinds: 'hhg', deg: 28, pitched: 0.8, wear: 3, life: 'shade .6 grille .7 cloth .25' } },
    rajasthan: { all: { unit: 6, h: 'stucco pink rose | peeled pink | stone pink', m: 'stucco pink rose sand | peeled pink | stone pink', pitched: 0, d: 'clay white earth', faces: [5, 2, 5], wear: 2, life: 'shade .7 grille .5 cloth .4 dish .3 rebar .15' }, village: { h: 'adobe mud | stucco sand' } },
    nepal: { all: { unit: 5, h: 'brick red | infill raw | stucco cream', m: 'brick red | infill raw | stucco cream rose', r: 'moss old | tin tins', pitched: 0.25, wear: 2, life: 'rebar .5 shade .4 sun .4 cloth .4 box .3' } },
    hindustan: { all: { unit: 5.5, h: 'stucco cream sand sky rose | peeled sand mint | infill raw', m: 'stucco sand cream mint | peeled sand rose | infill raw | concrete conc', d: 'any clay', pitched: 0.06, wear: 3, balcony: 0.85, awnings: 0.6, signs: 0.5, life: 'shade .75 grille .7 rebar .45 cloth .5 dish .35' }, village: { h: 'adobe mud | infill raw | stucco cream', r: 'thatch straw | tin iron', pitched: 0.3 } },
    guinea: { all: { h: 'stucco sand cream ochre | peeled sand | concrete conc', m: 'stucco sand ochre mint | peeled sand | infill conc', r: 'tin rust | seam paint', kinds: 'hhg', deg: 20, pitched: 0.9, wear: 3, awnings: 0.4, signs: 0.35, balcony: 0.7, life: 'shade .45 grille .9 dish .5 cloth .4 rebar .3' }, slab: { m: 'peeled sand cream | concrete conc', faces: [2, 2, 7], wear: 3 }, village: { h: 'adobe mud | stucco sand', r: 'tin rust | thatch straw', pitched: 1 } },
    sahel: { all: { h: 'adobe mud', m: 'adobe mud | stucco sand | peeled sand', d: 'earth earth white', pitched: 0.12, r: 'tin rust', wear: 2, faces: [2, 6, 2], balcony: 0.3, tank: '', life: 'dish .35 cloth .3 shade .15 rebar .1' } },
    rift: { all: { h: 'stucco sand grey | stone granite | rust iron rust', m: 'stone granite | stucco cream sand mint | concrete conc', r: 'tin tins | seam paint | tiles clay', kinds: 'hgg', pitched: 0.85, wear: 2, left: true, life: 'grille .8 dish .35 cloth .35 rebar .2' }, village: { h: 'adobe mud | rust iron', r: 'tin tins rust | thatch straw' } },
    nile: { all: { unit: 0, h: 'infill raw | stucco sand | peeled sand', m: 'infill raw | stucco sand cream | peeled sand', d: 'earth any', pitched: 0, faces: [2, 2, 2, 7], wear: 3, balcony: 0.85, awnings: 0.4, life: 'rebar .75 dish .9 cloth .55 roll .4' }, old: { m: 'peeled sand | stone sand | stucco ochre', faces: [5, 5, 2], unit: 7 }, office: { m: 'stucco sand cream | stone lias | concrete conc' } },
    gulf: { all: { h: 'stucco sand lime cream', m: 'stucco cream sand lime | stone lias | panel zinc', pitched: 0, d: 'white any', faces: [2, 3, 2, 6], wear: 0, life: 'garage .5 dish .5 grille .3' }, old: { h: 'adobe sand | rubble lias', faces: [2, 5], wear: 1 } },
    levant: { all: { h: 'stone lias', m: 'stone lias | stucco lime sand', d: 'white clay any', pitched: 0.12, r: 'tiles clay', faces: [2, 5, 2], tank: 'drum', life: 'sun .85 dish .5 cloth .35 roll .5 rebar .25 grille .4' }, old: { h: 'rubble lias | stone lias', wear: 2 } },
    anatolia: { all: { h: 'stucco cream rose mint | infill raw | boards oak', m: 'stucco cream ochre mint rose grey | infill raw', r: 'tiles clay | moss old', roofed: 0.6, pitched: 0.7, kinds: 'hh', deg: 18, faces: [2, 2, 5, 2], balcony: 1, life: 'sun .5 dish .5 cloth .35 rebar .15 roll .2' }, old: { h: 'boards oak brown granite | peeled ochre rose', m: 'stucco ochre rose mint | peeled ochre | brick red', faces: [5, 5, 2], unit: 6.5, wear: 2, life: 'box .3' }, village: { h: 'rubble lias | adobe mud | stucco lime' } },
    caucasus: { all: { h: 'brick red buff | stucco sand ochre | boards oak', m: 'brick buff red | stone pink | stucco sand rose mint', r: 'tin tins rust', faces: [5, 2, 5], wear: 3, balcony: 0.95, life: 'cloth .5 dish .4' } },
    persia: { all: { h: 'brick buff | adobe mud', m: 'brick buff | stone lias', pitched: 0, d: 'tar any earth', faces: [2, 2, 7], life: 'dish .3 cloth .2 grille .5' } },
    steppe: { all: { h: 'adobe sand | stucco lime sky | brick buff', m: 'stucco grey sand | brick buff | slabs pale', r: 'tin tins | seam paint', pitched: 0.85, kinds: 'hhg', deg: 22, wear: 2, life: 'dish .5 cloth .25' }, slab: { m: 'slabs tint pale | shuttered conc', wear: 3 } },
    denmark: { all: { h: 'brick red buff | stucco ochre rose lime', m: 'brick red buff | stucco ochre cream', r: 'tiles clay old | thatch straw', wear: 0, life: 'post .5 box .1' }, old: { unit: 7, h: 'stucco ochre rose cream mint | timber cream ochre' } },
    norway: { all: { h: 'boards white cream ochre falu grey', m: 'boards lime ochre | stucco grey ochre | brick red', r: 'tiles slate old | slate slate | seam paint', wear: 0, life: 'post .6 garage .4 box .15' }, farm: { h: 'boards falu white' } },
    sweden: { all: { h: 'boards ochre cream lime mint falu rose', m: 'stucco ochre rose cream mint | boards ochre lime | brick red', r: 'tiles clay old | seam paint', wear: 0, life: 'post .6 garage .3 box .2' }, village: { h: 'boards falu | boards falu ochre' }, farm: { h: 'boards falu', barn: 'boards falu' }, slab: { m: 'slabs pale tint | brick buff', wear: 0, life: 'cloth 0 dish .2 box .3' } },
    russia: { all: { h: 'logs oak | boards teal ochre sky falu | brick red', m: 'stucco ochre rose mint cream | brick red buff', r: 'tin paint tins', deg: 34, wear: 2, life: 'dish .3 cloth .15 garage .1' }, slab: { m: 'slabs pale grey tint | brick buff pink | slabs sky tint', wear: 3, faces: [7, 7, 7, 7, 2], balcony: 0.2 }, block: { faces: [5, 5, 2] }, village: { deg: 40, kinds: 'g' } },
    lowlands: { all: { unit: 5.6, h: 'brick dark | brick dark red | stucco lime', m: 'brick dark red | stucco lime', r: 'tiles old slate | moss old', deg: 44, kinds: 'g', wear: 0, chimneys: 0.8, faces: [5, 5, 2], mansard: 0, life: 'hoist .5 post .7 box .15' }, old: { h: 'brick dark | brick dark brown | stucco grey', m: 'brick dark | brick dark brown | stucco grey', faces: [5], roofed: 1 }, slab: { m: 'brick buff | slabs pale | brick red', wear: 0, faces: [7, 2, 7] } },
    sudeten: { all: { h: 'stucco cream sand mint rose | brick red | boards oak', m: 'stucco ochre cream mint rose | brick red | peeled sand', r: 'tiles clay old | tin tins | slate slate', wear: 2, life: 'dish .35 cloth .1 garage .3 post .3 ad .15' }, slab: { m: 'slabs cream mint tint rose | slabs pale tint', wear: 1, balcony: 0.5 }, old: { unit: 9, roofed: 0.8 }, village: { h: 'boards oak honey | stucco lime | brick red' } },
    german: { all: { h: 'stucco lime cream ochre mint | brick red', m: 'stucco cream ochre mint sand | stone lias | brick red', r: 'tiles clay old | slate slate', wear: 0, life: 'roll .55 post .6 garage .45 box .2' }, old: { h: 'timber lime ochre rose | stucco cream ochre', m: 'timber lime ochre | stucco cream ochre rose', faces: [5, 2, 5], roofed: 1, deg: 50, unit: 8, life: 'box .5 chairs .7' }, village: { h: 'timber lime cream | stucco lime cream | rubble lias', deg: 46 }, farm: { h: 'timber lime | brick red', barn: 'boards oak | timber cream' }, slab: { wear: 1, balcony: 0.7, m: 'slabs pale | slabs tint cream', life: 'box .15' } },
    balkans: { all: { h: 'stucco cream ochre mint rose | infill raw | rubble lias', m: 'stucco cream sand grey | infill raw | brick red', r: 'tiles clay | moss old', kinds: 'hhg', wear: 2, awnings: 0.3, life: 'dish .5 cloth .3 rebar .1 roll .25 garage .2' }, slab: { m: 'slabs pale tint | shuttered conc', wear: 3, balcony: 0.9 } },
    portugal: { all: { unit: 6, h: 'stucco lime cream ochre | rubble granite', m: 'azulejo sky lime | stucco cream ochre rose | azulejo mint cream | stone lias', r: 'tiles clay | moss old', faces: [5, 5, 2], wear: 2, awnings: 0.3, life: 'cloth .5 box .15 dish .3' } },
    andalusia: { all: { unit: 7, h: 'peeled white | stucco white ochre', m: 'stucco white ochre | peeled lime | brick buff', roofed: 0.6, life: 'grille .7 box .45 roll .35 cloth .2 dish .2' } },
    castile: { all: { h: 'stucco cream ochre | brick red buff | rubble lias', m: 'brick red buff | stucco cream ochre | stone lias', faces: [5, 2, 5, 2], life: 'roll .75 cloth .35 dish .25' }, slab: { m: 'brick red buff | slabs cream', faces: [2, 7, 2], balcony: 0.95 }, village: { h: 'rubble lias | adobe mud | stucco cream' } },
    mediterranean: { all: { wear: 2, h: 'stucco ochre rose cream | peeled ochre rose | rubble lias', m: 'stucco ochre rose cream sand | peeled ochre rose | stone lias', life: 'cloth .5 box .3 dish .25 chairs .6 grille .25 sun .15' }, slab: { m: 'slabs cream tint | stucco ochre', balcony: 1, awnings: 0.3, life: 'cloth .5 roll .7 dish .4' }, village: { h: 'rubble lias | stucco ochre | peeled ochre' } },
    france: { all: { m: 'stone lias | stone lias cream | stucco cream', life: 'box .2 chairs .7 ad .2' }, row: { m: 'stucco cream sand grey | brick red | peeled sand', faces: [5, 5, 2], mansard: 0.3, unit: 9, wear: 2 }, villa: { h: 'rubble lias | stucco cream | brick red', r: 'tiles clay old | slate slate', life: 'roll .5 post .7' }, slab: { m: 'slabs pale cream | slabs tint', wear: 1, balcony: 0.6, life: 'dish .4 roll .4 cloth .15' }, village: { h: 'rubble lias | stucco cream | timber cream', r: 'moss old | slate slate', faces: [5, 2] }, farm: { h: 'rubble lias', barn: 'rubble lias | boards oak' } },
    brittany: { as: 'france', all: { h: 'rubble granite | stucco white', r: 'slate slate' }, village: { h: 'rubble granite | stucco white', r: 'slate slate' } },
    britain: { all: { h: 'brick red buff | stucco lime', m: 'brick red buff | stone lias | stucco grey', life: 'post .7 dish .3 box .15 ad .2' }, row: { unit: 5.2, h: 'brick red | brick red buff | stucco cream', wear: 2 }, old: { h: 'stucco cream lime sky | brick red | timber lime', unit: 6 }, village: { h: 'rubble lias | brick red | timber lime', r: 'moss old | slate slate | thatch straw' }, slab: { m: 'brick brown buff | shuttered conc | slabs pale', faces: [2, 7, 7] } },
    scotland: { as: 'britain', all: { h: 'rubble granite | stucco grey', m: 'stone granite buff' }, row: { h: 'stone granite buff | rubble granite', unit: 6 }, village: { h: 'stucco white | rubble granite', r: 'slate slate' } },
    eire: { as: 'britain', all: { h: 'stucco cream ochre rose mint | rubble granite', m: 'brick red | stucco ochre mint rose' }, old: { h: 'stucco sun terra teal cream', unit: 6.5, signs: 0.4 } },
    alps: { all: { life: 'box .75 post .4 chairs .4', h: 'logs honey | stucco lime | boards honey', m: 'stucco lime sand | boards honey' }, farm: { barn: 'logs honey' } },
    iceland: { all: { life: 'post .5' } },
    aegean: { all: { h: 'stucco white | adobe white', d: 'white', wear: 0, life: 'box .45 sun .5 cloth .3 chairs .5' }, village: { h: 'adobe white | rubble lias' } },
    maghreb: { all: { wear: 2, h: 'stucco pink sand | adobe mud | peeled pink', m: 'stucco sand cream pink | peeled sand', d: 'earth white clay', life: 'dish .75 cloth .45 rebar .3 grille .5' } },
    cape: { all: { life: 'grille .5 dish .3 garage .4 post .4 sun .15' }, village: { h: 'stucco cream | rust iron | concrete conc', r: 'tin tins' } },
    america: { all: { h: 'boards lime cream mint sky | shingle oak granite | brick red', m: 'brick red buff | stucco cream sand | concrete conc', d: 'tar any', life: 'garage .7 post .8 dish .15 ad .3' }, old: { h: 'brick red dark | stucco sand', m: 'brick red dark | brick red buff', unit: 8, faces: [5, 5, 2], signs: 0.5, awnings: 0.5 }, farm: { h: 'boards white', barn: 'boards falu | boards falu white | sheet zinc' }, slab: { m: 'brick red buff | slabs pale', faces: [2, 7, 2] } },
    yankee: { as: 'america', all: { h: 'boards lime grey mint sky | shingle granite oak | brick red' }, row: { h: 'brick red dark | stone brown | brick red', m: 'brick red dark | stone brown | stone lias', unit: 6, faces: [5, 5, 5, 2], pitched: 0.1, signs: 0.12 } },
    dixie: { as: 'america', all: { h: 'boards white cream mint sky | brick red | stucco cream', r: 'slate brown slate | seam zinc paint', deg: 30 }, old: { h: 'brick red | stucco ochre rose | boards lime', m: 'brick red | stucco ochre rose mint', faces: [5, 5], unit: 7.5 } },
    pueblo: { as: 'america', all: { h: 'adobe mud | stucco sand', m: 'stucco sand | adobe mud', r: 'seam paint', pitched: 0.35, d: 'white tar' } },
    california: { as: 'america', all: { h: 'stucco cream lime sand | boards lime mint | shingle oak', m: 'stucco cream sand | brick red | concrete conc', r: 'slate brown slate | tiles clay', kinds: 'ghh', deg: 22, life: 'sun .05' } },
    mexico: { all: { unit: 6.5, h: 'stucco sun terra cream teal | peeled sun terra | infill conc', m: 'stucco sun terra cream teal | peeled ochre | concrete conc', d: 'clay any white', pitched: 0.05, faces: [5, 2, 5], wear: 2, life: 'rebar .4 grille .85 cloth .35 box .2 dish .3' }, village: { h: 'adobe mud | stucco cream sun | infill conc', r: 'tiles clay | tin rust', pitched: 0.4 } },
    antilles: { all: { h: 'boards ochre teal rose lime | peeled sun teal rose | concrete conc', m: 'peeled sun teal rose cream | stucco ochre mint', r: 'tin tins rust', kinds: 'hhg', pitched: 0.7, deg: 28, wear: 3, faces: [5, 2, 5], life: 'grille .7 cloth .4 rebar .15' }, old: { unit: 8 } },
    pampa: { all: { unit: 8, h: 'stucco cream sand | brick red | peeled sand', m: 'stucco cream sand grey | stone lias | brick red', r: 'tin rust | tiles clay', faces: [5, 2, 5, 2], balcony: 0.9, poles: '', life: 'grille .5 roll .5 cloth .2 garage .25' } },
    andes: { all: { unit: 5.5, h: 'infill raw | adobe mud | stucco sand teal', m: 'infill raw | brick red | stucco sand sky', d: 'any clay', pitched: 0.3, kinds: 'gs', deg: 18, r: 'tin rust | tiles clay', faces: [2, 2, 5, 7], wear: 3, balcony: 0.4, life: 'rebar .7 grille .6 cloth .4 dish .2' }, old: { h: 'peeled lime ochre | adobe mud | stucco white', m: 'peeled lime ochre | stucco lime teal', pitched: 0.95, kinds: 'g', deg: 24, r: 'moss old | tiles clay', roofed: 0.9, faces: [5, 5, 2], unit: 8, wear: 2, life: 'rebar 0 box .3' }, village: { h: 'adobe mud | infill raw', r: 'tiles clay | thatch straw | tin rust', pitched: 0.95 } },
    brazil: { all: { unit: 6, h: 'stucco cream ochre mint sky | peeled ochre rose | infill raw', m: 'stucco cream sand mint | tile grey sky | concrete conc', r: 'tiles clay | moss old', kinds: 'gsh', deg: 20, pitched: 0.65, wear: 2, balcony: 0.85, life: 'grille .8 rebar .3 cloth .4 dish .4 garage .25' }, row: { h: 'infill raw | infill raw | peeled ochre mint', m: 'infill raw | peeled sand', pitched: 0.25, r: 'tin rust', unit: 5, wear: 3, life: 'rebar .7 dish .6 cloth .5' }, old: { h: 'stucco sun rose teal cream | azulejo sky', m: 'stucco sun rose teal | azulejo sky | peeled ochre', pitched: 0.95, faces: [5, 5, 2], unit: 7, roofed: 0.9 } },
    oceania: { all: { h: 'brick red buff | boards lime mint cream | stucco cream', life: 'garage .7 post .7 sun .2' }, row: { h: 'brick red | stucco cream grey', unit: 5.5, faces: [5, 5, 2] } },
    queensland: { as: 'oceania', all: { h: 'boards white mint cream sky | brick red', r: 'seam zinc paint | tin iron', deg: 28, kinds: 'h' } }, aotearoa: { as: 'oceania', all: { h: 'boards white cream sky | brick red', r: 'seam paint zinc', deg: 27 } },
    latin: { all: { wear: 2, life: 'grille .7 rebar .3 cloth .35 dish .3' } }, north: { all: { life: 'post .4 garage .3 roll .15 box .15' } }, seasia: { all: { wear: 2, unit: 5, life: 'shade .4 grille .5 cloth .35' } }, southasia: { all: { wear: 3, life: 'shade .6 grille .6 cloth .4 rebar .3' } }, china: { all: { wear: 2, life: 'sun .4 cage .3 cloth .4' } },
    world: { all: { wear: 2, r: 'tin rust | tiles clay', pitched: 0.5, life: 'dish .35 cloth .3 grille .5' } },
};

/** Whose ways a place goes by (LOOKS), of the regions inside a region. */
export function peopleOf(lat, lon, name) {
    const x = ((lon + 180) % 360 + 360) % 360 - 180;
    return (name !== 'aegean' && name !== 'iceland' && name !== 'alps' && WHOSE.find(([, s, n, w, e]) => lat >= s && lat <= n && x >= w && x <= e)?.[0]) || name;
}

/** The styles of a place's quarters, geo/town.js regionOf's read by each. Later layers win; what is there of `life` is kept unless said anew. */
export function stylesOf(st, lat, lon) {
    const who = peopleOf(lat, lon, st.name), chain = [];
    for (let k = who; k; k = LOOKS[k]?.as) chain.unshift(LOOKS[k] ?? {});
    const plain = { hw: st.houseSkin.map((s) => [s, st.houses]), mw: st.midSkin.map((s) => [s, st.mids]), decks: [0], unit: 0, wear: 1, life: LIFE, barn: 'boards oak | sheet zinc | rust iron' };
    return Object.fromEntries(QUARTERS.map((q) => {
        const out = { ...st, ...plain, people: who, quarter: q };
        // (A country's own walls go before the quarter's usual ones, the quarter's way of life before the country's; and what a country says of just that quarter before all.)
        const own = chain.map((c) => layer(c.all ?? {})), usual = layer(READ[q]), just = chain.map((c) => layer(c[q] ?? {})), life = [...own, usual, ...just].reduce((s, o) => ({ ...s, ...o.life }), out.life);
        // (A quarter's usual life is a floor, not a lid, except for what it says there is none of.)
        for (const [k, v] of Object.entries(usual.life ?? {})) if (v && !just.some((o) => o.life?.[k] !== undefined)) life[k] = Math.max(v, ...own.map((o) => o.life?.[k] ?? 0));
        Object.assign(out, ...own, usual, ...just, { life });
        out.barn = parts(out.barn, SKIN);
        return [q, out];
    }));
}

/** Land uses that say what a quarter is. */
const USE = new Map([['industrial', 1], ['garages', 1], ['railway', 1], ['bus_station', 1], ['quarry', 1], ['military', 1], ['commercial', 2], ['retail', 3], ['school', 4], ['university', 4], ['college', 4], ['hospital', 4], ['kindergarten', 4]]);
/** A map polygon's use, or 0. @param {Record<string, any>} tags */
export const useOf = (tags) => USE.get(tags.class) ?? 0;

/** Cells (m) what stands about is counted by, three of them to a window; and those of the land uses. */
const CELL = 70, PLOT = 8, PLOTS = 720;
/** @returns {string} the quarter, by what stands in a window of 210 m about a house: `n` houses, `share` of the ground built on, `mean` footprint (m²), `high`: mean height (m), `slabs`, `tall`, `sheds`: shares of the built ground under long blocks, towers, and wide low halls; `use`: of the land */
export function quarterOf({ n, share, mean, high, slabs, tall, sheds, use }) {
    if (use === 1 || (sheds > 0.6 && use < 2 && share > 0.1)) return 'works';
    if (use === 4) return 'campus';
    if (tall > 0.3 || (use === 2 && high > 11)) return slabs > 0.6 && use !== 2 && share < 0.2 ? 'slab' : 'office';
    if (slabs > 0.45 && share < 0.30) return 'slab';
    if (n < 4.5 && share < 0.08) return 'farm';
    if (n < 22 && share < 0.13 && high < 9) return 'village';
    if (share > 0.40) return high > 24 ? 'office' : 'old';
    if (high < 9.5 && mean < 420) return share > 0.24 || n > 130 ? 'row' : 'villa';
    return high < 9.5 && share < 0.24 ? 'villa' : 'block';
}

/** Soft hills 0…1 over the map, `m` metres from one to the next, their heights dealt evenly. */
function hills(X, Y, m, k) {
    const x = X / m, y = Y / m, i = Math.floor(x), j = Math.floor(y), s = x - i, t = y - j, u = s * s * (3 - 2 * s), v = t * t * (3 - 2 * t);
    const h = (lots(i, j, k) * (1 - u) + lots(i + 1, j, k) * u) * (1 - v) + (lots(i, j + 1, k) * (1 - u) + lots(i + 1, j + 1, k) * u) * v;
    return (h * 2.6) % 1;
}

/**
 * Gives every house its quarter's style (`b.st`) and the key its street is in (`b.key`: neighbours choose alike), and takes rows of houses the
 * map has drawn as one apart: where people build wall to wall in narrow plots, a front a hundred metres long is twenty fronts. The outline stays the map's.
 * @param {object} map scenery.js's, heights guessed @param {object} st regionOf's @param {Function} fill scenery.js fillRings @param {Function} boxOf geo/town.js
 */
export function giveQuarters(map, st, lat, lon, fill, boxOf, w = NOWHERE) {
    const styles = stylesOf(st, lat, lon), cells = new Map(), key = (i, j) => i * 1e6 + j, of = map.buildings, area = (r) => { let s = 0; for (let i = 0, n = r.length; i < n; i += 2) s += r[i] * r[(i + 3) % n] - r[(i + 2) % n] * r[i + 1]; return Math.abs(s) / 2; };
    const { cell, u: U, v: V } = gridOf(w, PLOTS, PLOT), use = new Uint8Array(PLOTS * PLOTS);
    for (const r of map.uses ?? []) fill(r, PLOTS, cell, (i) => { use[i] = r.use; }, U, V);
    for (const b of of) {
        const r = b.whole ?? b.rings[0], n = r.length;
        let round = 0;
        for (let i = 0; i < n; i += 2) round += Math.hypot(r[(i + 2) % n] - r[i], r[(i + 3) % n] - r[i + 1]);
        b.ground = b.area ?? area(r);
        const k = key(Math.floor(w.X(b.ax) / CELL), Math.floor(w.Y(b.ay) / CELL)), c = cells.get(k) ?? new Float64Array(7), A = b.min > 0 ? 0 : b.ground, long = round * round / Math.max(b.ground, 1) > 19;
        cells.set(k, c);
        if (A > 20) c[0]++;
        c[1] += A; c[2] += A * b.h;
        if (b.h > 10.5 && b.h < 75 && A > 260 && A < 5200 && long) c[3] += A;
        if (b.h > 42) c[4] += A;
        if (b.h < 14 && A > 1100) c[5] += A;
    }
    const part = (v, out) => { const i = Math.floor(v - 1.5), f = v - 1.5 - i; out[0] = 1 - f; out[3] = f; return i; }, P = [0, 1, 1, 0], Q = [0, 1, 1, 0], s = new Float64Array(7), out = [];
    for (const b of of) {
        const X = w.X(b.ax), Y = w.Y(b.ay), I = part(X / CELL, P), J = part(Y / CELL, Q), i = Math.floor(b.ax / cell + U), j = Math.floor(b.ay / cell + V);
        s.fill(0);
        for (let a = 0; a < 4; a++) for (let e = 0; e < 4; e++) { const c = cells.get(key(I + a, J + e)), k = P[a] * Q[e]; if (c && k) for (let q = 0; q < 6; q++) s[q] += c[q] * k; }
        const built = Math.max(s[1], 1);
        b.quarter = quarterOf({ n: s[0], share: s[1] / (9 * CELL * CELL), mean: built / Math.max(s[0], 1), high: s[2] / built, slabs: s[3] / built, tall: s[4] / built, sheds: s[5] / built, use: i >= 0 && j >= 0 && i < PLOTS && j < PLOTS ? use[j * PLOTS + i] : 0 });
        b.st = styles[b.quarter];
        b.key = hills(X, Y, 95, 3);
        out.push(...(b.st.unit && !(b.min > 0) && b.rings.length === 1 && b.rings[0].length < 44 && b.h < 27 && Math.hypot(b.ax, b.ay) < APART ? apart(b, boxOf, area) : [b]));
    }
    map.buildings = out;
}

/** So near (m) rows are taken apart. */
const APART = 460;
function apart(b, boxOf, area) {
    const ring = b.rings[0], A = area(ring), q = A > 70 && A < 9000 ? boxOf(ring, A) : null, n = q ? Math.round(2 * q.hx / b.st.unit) : 0;
    if (n < 2 || q.fill < 0.8 || q.hy < 2.6 || q.hy > 26) return [b];
    const deep = q.hy > 12 ? 2 : 1, mid = q.x * q.ux + q.y * q.uy, off = q.y * q.ux - q.x * q.uy, S = b.seed * 2 ** 31 | 0, out = [];
    const at = (i) => (i <= 0 ? -1e4 : i >= n ? 1e4 : mid - q.hx + (i + 0.36 * (lots(S, i, 1) - 0.5)) * 2 * q.hx / n);
    for (let e = 0; e < deep; e++) {
        const half = deep < 2 ? ring : cut(ring, -q.uy, q.ux, e ? off : -1e4, e ? 1e4 : off);
        for (let i = 0; i < n; i++) {
            const r = cut(half, q.ux, q.uy, at(i), at(i + 1));
            if (r.length < 6 || area(r) < 1) continue;
            const seed = lots(S, i, 5 + e), more = b.storeys ? [-1, 0, 0, 0, 1][Math.floor(5 * lots(S, i, 9 + e))] : 0, storeys = b.storeys && Math.max(1, b.storeys + more);
            out.push({ ...b, rings: [r], whole: undefined, area: area(r), seed, row: [q.ux, q.uy], ...(storeys && { storeys, h: 0.9 + 3.2 * storeys }) });
        }
    }
    return out;
}
/** The part of a ring between two lines across (ux, uy). */
function cut(ring, ux, uy, lo, hi) {
    let r = ring;
    for (const [s, d] of [[1, lo], [-1, -hi]]) {
        const out = [];
        for (let i = 0, n = r.length; i < n; i += 2) {
            const j = (i + 2) % n, a = s * (r[i] * ux + r[i + 1] * uy) - d, b = s * (r[j] * ux + r[j + 1] * uy) - d;
            if (a >= 0) out.push(r[i], r[i + 1]);
            if (a * b < 0) { const t = a / (a - b); out.push(r[i] + (r[j] - r[i]) * t, r[i + 1] + (r[j + 1] - r[i + 1]) * t); }
        }
        r = out;
    }
    return r;
}

/** One of a list, as the street has it: neighbours alike, now and then an odd one out. `k`: the street's key, `lot`: the house's own. */
export const alike = (list, k, lot) => list[Math.min(list.length - 1, Math.floor((lot > 0.93 ? (lot - 0.93) / 0.07 : (k + 0.42 * lot) % 1) * list.length))];
