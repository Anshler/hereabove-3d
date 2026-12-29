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
import { VILLAGE } from './heights.js';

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
    lime: 'efeade e6e1d3 dcd6c6', white: 'f5f3ed efece4 f8f6f2', cream: 'ecdfc2 e3d3b0 e9dcc0', sand: 'dccaa6 d2bd96 c9b28a', ochre: 'e3cda0 dbbf8c e0c6a4', rose: 'dfb09a d69f89 e3c1a9', mint: 'd0dac6 c2cfbe d9dfcc', sky: 'c6d3d6 b5c5ca d3dcdb', grey: 'd3cfc5 c5c1b6 b9b5aa',
    terra: 'c98a6c d09d7c b97b62', sun: 'd9b478 ddc290 cfa870', teal: 'a3bab4 94aca8 b3c4be',
    red: '9e6854 915e4c a97661', dark: '7a4c40 8a5646 6c4a40 9b6650', buff: 'b39672 c2a886 a99278', ash: '8b8680 7d7a75 99918a', raw: 'a47059 ae7b64 966654',
    oak: '7a6650 6b5946 8a7660', soot: '5f4e40 51443a 6d5a48', falu: '97503f a05a46 8a4838', honey: '8a6242 6f4c33 a27a52', conc: 'b7b3a8 a9a59a c4c0b5', zinc: 'a9b0b3 b9b8b0 98a3a7', iron: '8f8d86 9a9a94 84867f', brown: '7d5a48 8a6450 6f5142',
    pale: 'd2cec2 c5c0b3 d9d2c0', tint: 'd3c3a3 b9c0bb cdb49a', mud: 'b98a62 a97c57 c69a70', lias: 'd9cdb2 cdbf9f e2d8c3', granite: 'a39d92 948f86 b0a898', pink: 'd9a68a cf987c e0b79c',
    clay: 'a0634b 935842 ab7056', old: '80594a 755044 8a6250', ink: '48525f 3d4650 56616c', slate: '545a62 4a525a 61656a', tins: '8a5a48 7f8a8c 5f7f93 7d8a76', rust: '8a7a6c 7d5f50 968c80', paint: '5f7480 7a4a40 54655c 4c5356', straw: '8d7a58 7f7056',
};
const hex = (s) => [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
/** 'brick dark red, stucco lime' → [[material, its colours], …]: the first are the most usual. */
const parts = (s, names) => s.split(',').map((p) => { const [name, ...c] = p.trim().split(' '); return [names[name], c.flatMap((k) => TONES[k].split(' ').map(hex))]; });
/** What shows that somebody lives there, and the share of houses (or windows, balconies) that have it where it is usual; `cloth3`: three in ten. */
const LIFE = { cloth: 0.4, dish: 0.4, sun: 0.5, grille: 0.6, box: 0.3, shade: 0.6, cage: 0.35, garage: 0.5, post: 0.6, rebar: 0.4, garden: 0.3, ad: 0.15, roll: 0.5, hoist: 0.5, chairs: 0.5 };
/** Walls of houses / of what is larger ('=': the same) / roofs / life / whatever else geo/town.js REGIONS has. What is empty stays as it was. */
function layer(line) {
    const [h, m, r, l, rest] = line.split('/').map((v) => v.trim()), out = {}, life = {};
    if (h) out.hw = parts(h, SKIN);
    if (m) out.mw = m === '=' ? out.hw : parts(m, SKIN);
    if (r) out.cover = parts(r, COVER).map(([[mat, old], c]) => [mat, c, old]);
    for (const w of l ? l.split(' ') : []) { const [, k, n] = /^(\D+)(\d*)$/.exec(w); life[k] = n ? n / 10 : LIFE[k]; }
    for (const w of rest ? rest.split(' ') : []) { const [k, v] = w.split('='); out[k] = k === 'faces' ? [...v].map(Number) : k === 'decks' ? v.split('+').map((d) => DECK[d]) : k === 'barn' ? parts(v.replaceAll('+', ' '), SKIN) : k === 'kinds' ? v : Number(v); }
    return [out, life];
}
const table = (s) => new Map(s.trim().split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), layer(l.slice(i + 1))]; }));

/** What each kind of quarter is like anywhere. */
const READ = table(`
old: / / / chairs ad /
row: / / / dish2 cloth1 ad post4 /
villa: / / / garage post / signs=.05 blades=0
slab: / slabs pale, slabs pale tint / / dish3 cloth3 / decks=tar+tar+any faces=7772 roofed=0 mansard=0 unit=0 balcony=.45 awnings=.05 signs=.1 blades=0 wear=2
block: / / / dish2 garden1 /
office: / concrete conc, stone lias, shuttered conc, panel zinc / / cloth0 dish0 garden2 rebar0 cage0 / decks=any+tar+green faces=33643 roofed=0 mansard=0 unit=0 balcony=.08 awnings=.1 blades=.1 wear=0
works: sheet zinc / sheet zinc pale, concrete conc, rust iron / seam zinc iron, tin rust / garage8 cloth0 dish0 cage0 / decks=tar+tar+any faces=0603 roofed=0 mansard=0 unit=0 balcony=0 awnings=0 signs=.12 blades=0 chimneys=0 wear=2
campus: / / / cloth0 dish0 garage0 rebar0 / decks=any+green+tar unit=0 awnings=0 signs=.04 blades=0 balcony=.1
village: / / / garage3 post / signs=.06 blades=0
farm: / / / garage2 post3 / signs=0 blades=0 wear=2`);
/** Whose ways a place goes by: name, south, north, west, east. The first box that holds it. */
const WHOSE = `vietnam 16.5 23.4 103 108.4,vietnam 8 16.5 105.05 109.6,philippines 4.5 19 117 127,canton 21.8 24.6 111.5 117.3,siam 7 23 97 107,malay -11 7.6 94 127,nepal 26.6 30.5 80.2 88.3,bengal 20.8 27 87.2 95,kerala 5 13.6 74 82,rajasthan 23.2 28.2 69 77.6,hindustan 13 35 66 88,
jiangnan 24.6 32.9 108 123,korea 32.9 38.7 125.9 129.7,beifang 32.9 50.2 95 131,sahel 10.6 18 -17.6 38,guinea -14 10.6 -17.6 28.9,rift -21 15 28.9 51,nile 21 31.8 28.5 34.2,gulf 21 31 46 59.9,levant 29.4 36.8 34.2 43.5,anatolia 36 42.3 28.4 43.5,persia 25 40 43.5 63.5,steppe 36 51 50.6 87,
nordic 57.8 71.4 4.4 28.2,nordic 55.2 57.8 10.9 19.6,russia 50.2 78 31.6 180,russia 57.4 70.5 28.2 31.6,lowlands 49.6 53.7 2.6 7.1,sudeten 45.5 59.9 14.9 40.5,balkans 40.6 45.5 18.5 31,german 47.2 55.1 5.95 14.9,
portugal 36.9 42.2 -9.6 -6.7,iberia 35.9 43.8 -9.4 3.4,granite 47.3 48.95 -5.2 -1.6,granite 54.9 61 -8 -.6,yankee 38.4 47.6 -80.6 -66.8,pueblo 31 37.6 -124.5 -102.9,
mexico 14.3 32.6 -118 -88.9,antilles 7.5 24.2 -88.9 -59,pampa -56 -27.5 -76 -53.2,andes -27.5 12.6 -81.6 -62,brazil -34 5.4 -62 -34`.split(/,\s*/).map((s) => s.split(' ').map((v, i) => (i ? Number(v) : v)));
/** How each of them builds and lives; and, after a dot, in one kind of quarter. */
const LOOKS = table(`
japan: stucco lime cream grey, boards oak, tile grey sand, sheet zinc / tile lime grey sand buff, stucco lime, shuttered conc / tiles ink, seam paint, moss ink, slate slate / cloth5 dish3 garden1 post /
japan.old: boards soot oak, stucco cream sand, rust iron / / moss ink, tiles ink, tin paint / / pots=.75 wear=2
japan.row: stucco lime cream grey, boards oak soot, sheet zinc, tile grey / / / / pots=.55 wear=2
japan.office: / tile grey sand, stucco lime cream, concrete conc, shuttered conc / / dish1 / faces=23262324 balcony=.75 signs=1 blades=.9 awnings=.15
japan.slab: / slabs lime pale, concrete conc / / cloth7 / balcony=1 faces=2227 signs=.03
japan.village: boards oak soot, stucco cream / / moss ink, tiles ink old, tin paint / / wear=2
korea: brick red, stucco grey / stucco grey lime, brick red, tile grey / / cloth3 cage1 garden dish2 /
korea.office: / tile grey, stucco lime grey, shuttered conc / / / faces=32623 balcony=.4
korea.slab: / slabs lime grey sky / / / wear=0 balcony=.2
beifang: brick ash, brick red / stucco sand grey, brick red ash, tile cream / tiles slate, moss slate, tin paint / sun cloth2 grille cage2 / wear=2
beifang.old: brick ash / / / / pitched=.95 kinds=g faces=252 roofed=.6
jiangnan: stucco lime, tile grey pink, infill raw / tile cream grey rose, stucco lime sand, peeled lime / tiles ink, moss slate / cloth5 cage sun grille3 / wear=2
jiangnan.old: peeled lime, boards soot / / / / pitched=.95 kinds=g roofed=.8
canton: tile grey rose mint, stucco sand / tile grey rose mint cream, peeled grey rose mint / / cage5 cloth6 shade3 garden2 / unit=6 wear=3 blades=.6 faces=2227
vietnam: stucco cream ochre mint sky, peeled ochre cream mint, tile mint grey / stucco cream ochre mint, peeled ochre mint, tile grey / tin tins, moss old, tiles clay / shade cage cloth garden5 grille sun3 / unit=5.2 decks=clay+any+any wear=2 kinds=s faces=2225
vietnam.old: / / / / pots=.7 blades=.35 faces=225 awnings=.85 wear=3
vietnam.office: / tile mint grey, stucco cream ochre, shuttered conc / / cage4 / faces=23262 balcony=.6 wear=1
vietnam.villa: stucco ochre cream, peeled ochre / / moss old, tiles clay / / faces=52 pitched=.8 unit=0
vietnam.slab: / concrete conc, peeled ochre sand / / cage7 cloth6 / wear=3
vietnam.village: stucco cream ochre sky, boards oak, rust iron, infill raw / / tin tins, moss old, thatch straw / / pitched=.8 unit=0
siam: stucco cream grey sky, boards oak, rust iron / stucco grey cream mint, peeled grey, tile sky / tin tins, tiles clay / shade cage2 grille cloth3 garden dish / unit=4.5 wear=2
siam.village: boards oak honey, stucco cream / / / / pitched=.95 unit=0
malay: stucco lime cream mint, peeled cream, rust iron / stucco cream ochre sky, peeled sand / tiles clay, moss old, tin rust / shade3 grille dish cloth3 / unit=5.5 kinds=hhg pitched=.9 deg=28 wear=2
philippines: concrete conc, stucco cream sky, rust iron / stucco sand mint rose, concrete conc, infill conc / tin tins rust / cage grille8 cloth rebar3 / pitched=.85 wear=3
bengal: peeled cream mint rose, infill raw, rust iron / peeled cream mint rose, infill raw, stucco sand sky / / shade8 grille9 rebar6 cloth5 garden dish2 / faces=22726 pitched=.1 wear=3 balcony=.9 signs=.4
bengal.village: rust iron, adobe mud / / tin iron rust, thatch straw / / pitched=.95
kerala: stucco lime cream mint, peeled cream, rubble terra / stucco cream sand mint, peeled sand / moss old, tiles clay / shade grille7 cloth3 / kinds=hhg deg=28 pitched=.8 wear=3
rajasthan: stucco pink rose, peeled pink, stone pink / stucco pink rose sand, peeled pink, stone pink / / shade7 grille5 cloth dish3 rebar2 / unit=6 pitched=0 decks=clay+white+earth faces=525 wear=2
nepal: brick red, infill raw, stucco cream / = / moss old, tin tins / rebar5 shade4 sun4 cloth box / unit=5 pitched=.25 wear=2
hindustan: stucco cream sand sky rose, peeled sand mint, infill raw / stucco sand cream mint, peeled sand rose, infill raw, concrete conc / / shade8 grille7 rebar5 cloth5 dish / unit=5.5 decks=any+clay pitched=.06 wear=3 balcony=.85 awnings=.6 signs=.5
hindustan.village: adobe mud, infill raw, stucco cream / / thatch straw, tin iron / / pitched=.3
guinea: stucco sand cream ochre, peeled sand, concrete conc / stucco sand ochre mint, peeled sand, infill conc / tin rust, seam paint / shade5 grille9 dish5 cloth rebar3 / kinds=hhg deg=20 pitched=.9 wear=3 awnings=.4 signs=.35 balcony=.7
guinea.slab: / peeled sand cream, concrete conc / / / faces=227 wear=3
guinea.village: adobe mud, stucco sand / / tin rust, thatch straw / / pitched=1
sahel: adobe mud / adobe mud, stucco sand, peeled sand / tin rust / dish cloth3 shade2 / decks=earth+earth+white pitched=.12 wear=2 faces=262 balcony=.3
rift: stucco sand grey, stone granite, rust iron rust / stone granite, stucco cream sand mint, concrete conc / tin tins, seam paint, tiles clay / grille8 dish cloth rebar2 / kinds=hgg pitched=.85 wear=2
rift.village: adobe mud, rust iron / / tin tins rust, thatch straw / /
nile: infill raw, stucco sand, peeled sand / infill raw, stucco sand cream, peeled sand / / rebar7 dish9 cloth5 roll4 / decks=earth+any pitched=0 faces=2227 wear=3 balcony=.85 awnings=.4
nile.old: / peeled sand, stone sand, stucco ochre / / / faces=552 unit=7
gulf: stucco sand lime cream / stucco cream sand lime, stone lias, panel zinc / / garage dish5 grille3 / pitched=0 decks=white+any faces=2326 wear=0
gulf.old: adobe sand, rubble lias / / / / faces=25
maghreb: stucco pink sand, adobe mud, peeled pink / stucco sand cream pink, peeled sand / / dish7 cloth5 rebar3 grille5 / wear=2 decks=earth+white+clay
levant: stone lias / stone lias, stucco lime sand / tiles clay / sun8 dish5 cloth roll5 rebar3 grille4 / decks=white+clay+any pitched=.12 faces=252
levant.old: rubble lias, stone lias / = / / / wear=2
anatolia: stucco cream rose mint, infill raw, boards oak / stucco cream ochre mint rose grey, infill raw / tiles clay, moss old / sun5 dish5 cloth rebar2 roll2 / roofed=.6 pitched=.7 kinds=hh deg=18 faces=2252 balcony=1
anatolia.old: boards oak brown granite, peeled ochre rose / stucco ochre rose mint, peeled ochre, brick red / / box / faces=552 unit=6.5 wear=2
persia: brick buff, adobe mud / brick buff, stone lias / / dish3 cloth2 grille5 / pitched=0 decks=tar+any+earth faces=227
steppe: adobe sand, stucco lime sky, brick buff / stucco grey sand, brick buff, slabs pale / tin tins, seam paint / dish5 cloth3 / pitched=.85 kinds=hhg deg=22 wear=2
nordic: boards ochre cream lime mint falu rose / stucco ochre rose cream mint, boards ochre lime, brick red / tiles clay old, seam paint, slate slate / post garage3 box2 / wear=0
nordic.village: boards falu, boards falu ochre white / / / /
nordic.farm: boards falu / / / / barn=boards+falu
nordic.slab: / slabs pale tint, brick buff / / cloth0 dish2 box3 / wear=0
russia: logs oak, boards teal ochre sky falu, brick red / stucco ochre rose mint cream, brick red buff / tin paint tins / dish3 cloth2 garage1 / deg=36 wear=2
russia.slab: / slabs pale grey tint, brick buff pink, slabs sky tint / / / wear=3 faces=77772 balcony=.2
lowlands: brick dark, brick dark red, stucco lime / = / tiles old slate, moss old / hoist post7 box2 / unit=5.6 deg=44 kinds=g wear=0 chimneys=.8 faces=552 mansard=0
lowlands.old: brick dark, brick dark brown, stucco grey / = / / / faces=5 roofed=1
sudeten: stucco cream sand mint rose, brick red, boards oak / stucco ochre cream mint rose, brick red, peeled sand / tiles clay old, tin tins, slate slate / dish cloth1 garage3 post3 ad / wear=2
sudeten.old: / / / / unit=9 roofed=.8
sudeten.slab: / slabs cream mint tint rose, slabs pale tint / / / wear=1 balcony=.5
balkans: stucco cream ochre mint rose, infill raw, rubble lias / stucco cream sand grey, infill raw, brick red / tiles clay, moss old / dish5 cloth3 rebar1 roll3 garage2 / kinds=hhg wear=2 awnings=.3
north: / / / post4 garage3 roll2 box2 /
balkans.old: stucco cream ochre rose, rubble lias / stucco cream ochre rose, stone lias / / / faces=5 roofed=.9 balcony=.1
german: stucco lime cream ochre mint, brick red / stucco cream ochre mint sand, stone lias, brick red / tiles clay old, slate slate / roll post garage box2 / wear=0
german.old: timber lime ochre rose, stucco cream ochre / timber lime ochre, stucco cream ochre rose / / box5 chairs7 / faces=525 roofed=1 deg=50 unit=8
german.village: timber lime cream, stucco lime cream, rubble lias / / / / deg=46
german.farm: timber lime, brick red / / / / barn=boards+oak,timber+cream
portugal: stucco lime cream ochre, rubble granite / azulejo sky lime, stucco cream ochre rose, azulejo mint cream, stone lias / tiles clay, moss old / cloth5 box2 dish3 / unit=6 faces=552 wear=2 awnings=.3
portugal.old: / / / / faces=5 roofed=.9 balcony=.15 wear=2
iberia: peeled white, stucco white ochre, rubble lias / stucco white ochre, brick red buff, stone lias / tiles clay / grille5 box3 roll cloth3 dish3 / faces=552 awnings=.5
iberia.old: / / / / faces=5 roofed=.9 balcony=.15 wear=2
iberia.slab: / brick red buff, slabs cream / / / faces=272 balcony=.95
mediterranean: stucco ochre rose cream, peeled ochre rose, rubble lias / stucco ochre rose cream sand, peeled ochre rose, stone lias / / cloth5 box dish3 chairs grille3 sun1 / wear=2
mediterranean.old: stucco ochre rose sand, peeled ochre rose, brick red buff, rubble lias / stucco ochre rose sand, brick red buff, stone lias, peeled ochre / tiles clay, moss old / box5 cloth3 chairs / faces=5 roofed=.95 balcony=.05 awnings=.35 wear=2
mediterranean.village: rubble lias, stucco ochre, peeled ochre / / / /
france: / stone lias, stone lias cream, stucco cream / / box2 chairs7 ad2 /
france.old: stone lias, stucco cream sand / stone lias cream, stucco cream sand / / box4 chairs7 / faces=5 balcony=.1
france.row: / stucco cream sand grey, brick red, peeled sand / / / faces=552 mansard=.3 unit=9 wear=2
france.slab: / slabs pale cream, slabs tint / / roll4 / wear=1 balcony=.6
france.village: rubble lias, stucco cream, timber cream / / moss old, slate slate / / faces=52
granite: rubble granite, stucco white / stone granite buff / slate slate / post box2 /
britain: brick red buff, stucco lime / brick red buff, stone lias, stucco grey / / post7 dish3 box2 ad2 /
britain.row: brick red, brick red buff, stucco cream / / / / unit=5.2 wear=2
britain.village: rubble lias, brick red, timber lime / / moss old, slate slate, thatch straw / /
alps: logs honey, stucco lime, boards honey / stucco lime sand, boards honey / / box7 post4 chairs /
alps.farm: / / / / barn=logs+honey
aegean: stucco white, adobe white / / / box5 sun5 cloth3 chairs / decks=white wear=0
cape: / / / grille5 dish3 garage post4 /
america: boards lime cream mint sky, shingle oak granite, brick red / brick red buff, stucco cream sand, concrete conc / / garage7 post8 dish2 ad3 / decks=tar+any
america.old: brick red dark, stucco sand / brick red dark, brick red buff / / / unit=8 faces=552 signs=.5 awnings=.5
america.farm: boards white / / / / barn=boards+falu,boards+falu+white,sheet+zinc
yankee.row: brick red dark, stone brown, brick red / brick red dark, stone brown, stone lias / / / unit=6 faces=5552 pitched=.1 signs=.12
pueblo: adobe mud, stucco sand cream / stucco sand cream, adobe mud / tiles clay, seam paint / / pitched=.4 decks=white+tar
mexico: stucco sun terra cream teal, peeled sun terra, infill conc / stucco sun terra cream teal, peeled ochre, concrete conc / tiles clay, tin rust / rebar4 grille8 cloth box2 dish3 / unit=6.5 decks=clay+any+white pitched=.05 faces=525 wear=2
antilles: boards ochre teal rose lime, peeled sun teal rose, concrete conc / peeled sun teal rose cream, stucco ochre mint / tin tins rust / grille7 cloth rebar2 / kinds=hhg pitched=.7 deg=28 wear=3 faces=525
pampa: stucco cream sand, brick red, peeled sand / stucco cream sand grey, stone lias, brick red / tin rust, tiles clay / grille5 roll cloth2 garage3 / unit=8 faces=5252 balcony=.9
andes: infill raw, adobe mud, stucco sand teal / infill raw, brick red, stucco sand sky / tin rust, tiles clay / rebar7 grille cloth dish2 / unit=5.5 decks=any+clay pitched=.3 kinds=gs deg=18 faces=2257 wear=3
andes.old: peeled lime ochre, adobe mud, stucco white / peeled lime ochre, stucco lime teal / moss old, tiles clay / rebar0 box / pitched=.95 kinds=g deg=24 roofed=.9 faces=552 unit=8 wear=2
andes.village: adobe mud, infill raw / / tiles clay, thatch straw, tin rust / / pitched=.95
brazil: stucco cream ochre mint sky, peeled ochre rose, infill raw / stucco cream sand mint, tile grey sky, concrete conc / tiles clay, moss old / grille8 rebar3 cloth dish garage3 / unit=6 kinds=gsh deg=20 pitched=.65 wear=2 balcony=.85
brazil.row: infill raw, infill raw, peeled ochre mint / infill raw, peeled sand / tin rust / rebar7 dish6 cloth5 / pitched=.25 unit=5 wear=3
brazil.old: stucco sun rose teal cream, azulejo sky / stucco sun rose teal, azulejo sky, peeled ochre / / / pitched=.95 faces=552 unit=7 roofed=.9
oceania: brick red buff, boards lime mint cream, stucco cream / / tiles clay, seam zinc paint, tin iron / garage7 post7 sun2 /
latin: / / / grille7 rebar3 cloth dish3 / wear=2
seasia: / / / shade4 grille5 cloth / wear=2 unit=5
southasia: / / / shade grille cloth rebar3 / wear=3
china: / / / sun4 cage3 cloth / wear=2
world: / / tin rust, tiles clay / dish cloth3 grille5 / wear=2 pitched=.5`);
/** Built of brick once, the works of these. */
const MILLS = /^(britain|granite|lowlands|german|sudeten|nordic|russia|france|america|yankee)$/;

/** Whose ways a place goes by (LOOKS): a region's own, or those of a part of it. */
export function peopleOf(lat, lon, name) {
    const x = ((lon + 180) % 360 + 360) % 360 - 180;
    return (!/^(aegean|iceland|alps|cape)$/.test(name) && WHOSE.find(([, s, n, w, e]) => lat >= s && lat <= n && x >= w && x <= e)?.[0]) || name;
}

/** What the signs of a place are written in (shaders/scenery.glsl.js SCRIPT_CHUNK): 0 letters, 1 characters in squares, 2 a line with strokes over it, 3 strokes under a line. */
export const scriptOf = (lat, lon, who) => (/^(japan|korea|china|beifang|jiangnan|canton)$/.test(who) ? 1 : /^(maghreb|gulf|nile|levant|persia)$/.test(who) || (lat > 34 && lat < 37.4 && lon > -2.2 && lon < 11.2) ? 2 : /^(southasia|hindustan|rajasthan|bengal|nepal|kerala)$/.test(who) ? 3 : 0);

/** The styles of a place's quarters: geo/town.js regionOf's, what its people have, what the quarter is like anywhere, and what these people make of it, each over the last. */
export function stylesOf(st, lat, lon) {
    const who = peopleOf(lat, lon, st.name), names = who === 'yankee' ? ['america', who] : [who], none = [{}, {}];
    const plain = { hw: st.houseSkin.map((s) => [s, st.houses]), mw: st.midSkin.map((s) => [s, st.mids]), decks: [0], unit: 0, wear: 1, barn: parts('boards oak, sheet zinc', SKIN) };
    return Object.fromEntries([...READ.keys()].map((q) => {
        const usual = READ.get(q), own = names.map((n) => LOOKS.get(n) ?? none), just = names.map((n) => LOOKS.get(`${n}.${q}`) ?? none), life = {};
        // (A quarter's usual life is a floor under the people's, except for what it says there is none of.)
        for (const [, l] of own) Object.assign(life, l);
        for (const [k, v] of Object.entries(usual[1])) life[k] = v && Math.max(v, life[k] ?? 0);
        for (const [, l] of just) Object.assign(life, l);
        for (const k in LIFE) life[k] ??= 0;
        const out = Object.assign({ ...st, ...plain }, ...own.map(([o]) => o), usual[0], ...just.map(([o]) => o), { people: who, quarter: q, life });
        if (out.wear > 1 && out.barn === plain.barn) out.barn = [...out.barn, ...parts('rust iron', SKIN)];
        if (q === 'works' && MILLS.test(who)) out.mw = parts('brick red dark, sheet zinc pale, concrete conc', SKIN);
        return [q, out];
    }));
}

/** Land uses that say what a quarter is. */
const USE = new Map([['industrial', 1], ['garages', 1], ['railway', 1], ['bus_station', 1], ['quarry', 1], ['military', 1], ['commercial', 2], ['retail', 3], ['school', 4], ['university', 4], ['college', 4], ['hospital', 4], ['kindergarten', 4]]);
/** A map polygon's use, or 0. @param {Record<string, any>} tags */
export const useOf = (tags) => USE.get(tags.class) ?? 0;

/** Cells (m) what stands about is counted by, three of them to a window; and those of the land uses. */
const CELL = 70, PLOT = 8, PLOTS = 720;
/** @returns {string} the quarter, by what stands in a window of 210 m about a house: `n` houses, `share` of the ground built on, `mean` footprint (m²), `high`: mean height (m), `slabs`, `tall`, `sheds`: shares of the built ground under long blocks, towers, and wide low halls; `use`: of the land; `small`, `town`: the map calls the place a village, or a town */
export function quarterOf({ n, share, mean, high, slabs, tall, sheds, use, small = false, town = false }) {
    if (use === 1 || (sheds > 0.6 && use < 2 && share > 0.1 && share < 0.55)) return 'works';
    if (use === 4) return 'campus';
    if (tall > 0.3 || (use === 2 && high > 11 && share < 0.42)) return slabs > 0.6 && use !== 2 && share < 0.2 ? 'slab' : 'office';
    if (slabs > 0.45 && share < 0.30) return 'slab';
    if (n < 4.5 && share < 0.08) return 'farm';
    if (n < 22 && share < 0.13 && high < 9) return 'village';
    if (small) return share > 0.24 ? 'old' : 'village';
    // (Very small houses wall to wall are no old town but what people built for themselves.)
    if (share > 0.40) return high > 24 ? 'office' : mean < 95 && high < 14 ? 'row' : 'old';
    if (high < 9.5 && mean < 420) return share > 0.24 || n > 130 ? 'row' : 'villa';
    return high < 9.5 && share < 0.24 ? 'villa' : town && high < 14 && (share > 0.30 || share < 0.24) ? (share > 0.30 ? 'old' : 'villa') : 'block';
}

/** Soft hills 0…1 over the map, `m` metres from one to the next, their heights dealt evenly. */
function hills(X, Y, m, k) {
    const x = X / m, y = Y / m, i = Math.floor(x), j = Math.floor(y), s = x - i, t = y - j, u = s * s * (3 - 2 * s), v = t * t * (3 - 2 * t);
    const h = (lots(i, j, k) * (1 - u) + lots(i + 1, j, k) * u) * (1 - v) + (lots(i, j + 1, k) * (1 - u) + lots(i + 1, j + 1, k) * u) * v;
    return (h * 2.6) % 1;
}

/**
 * Gives every house (its height known) its quarter's style (`b.st`) and the key its street is in (`b.key`: neighbours choose alike), and takes rows of houses the
 * map has drawn as one apart: where people build wall to wall in narrow plots, a front a hundred metres long is twenty fronts. The outline stays the map's.
 * @param {object} map scenery.js's, heights guessed @param {object} st regionOf's @param {Function} fill scenery.js fillRings @param {Function} boxOf geo/town.js
 * @param {string} [size] what the map calls the place (scenery.js placeAbout)
 * @param {number} [within] houses whose middle is farther off (m) are not drawn: they count for their neighbours' quarter and get none themselves
 */
export function giveQuarters(map, st, lat, lon, fill, boxOf, w = NOWHERE, within = Infinity, size = '') {
    const small = VILLAGE.test(size), town = size === 'town';
    const holy = holyOf(map), styles = stylesOf(st, lat, lon), of = map.buildings, { cell, u: U, v: V } = gridOf(w, PLOTS, PLOT), use = new Uint8Array(PLOTS * PLOTS), out = [];
    // (In a village the houses may be a storey higher, and a little larger, than elsewhere in the country; nothing there or in a small town has storeys of flats or offices: geo/town.js dress.)
    if (small || town) for (const q of ['old', 'row', 'villa', 'village', 'campus', 'block']) styles[q] = { ...styles[q], homely: true, ...(small && q !== 'campus' && { houseH: Math.max(styles[q].houseH, 12.5), houseA: Math.max(styles[q].houseA, 350) }) };
    for (const r of map.uses ?? []) fill(r, PLOTS, cell, (i) => { use[i] = r.use; }, U, V);
    // (Two empty cells all round.)
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    for (const b of of) { const x = w.X(b.ax) / CELL, y = w.Y(b.ay) / CELL; if (x < i0) i0 = x; if (x > i1) i1 = x; if (y < j0) j0 = y; if (y > j1) j1 = y; }
    i0 = Math.floor(i0) - 2; j0 = Math.floor(j0) - 2;
    const n = Math.floor(i1) - i0 + 3, K = 6, cells = new Float64Array(of.length ? K * n * (Math.floor(j1) - j0 + 3) : 0);
    for (const b of of) {
        if (b.ghost) continue;                               // (a box of a famous building is no house: geo/landmarks.js)
        const o = K * ((Math.floor(w.Y(b.ay) / CELL) - j0) * n + Math.floor(w.X(b.ax) / CELL) - i0), A = b.min > 0 ? 0 : b.area, { h } = b;
        if (A > 20) cells[o]++;
        cells[o + 1] += A; cells[o + 2] += A * h;
        const long = A > 260 ? roundOf(b) : 0;
        // (In a village only those somebody has measured: a long house of a guessed height is no slab.)
        if (h > 10.5 && h < 75 && !(small && b.storeys) && A > 260 && A < 5200 && long * long > 19 * A) cells[o + 3] += A;
        if (h > 42) cells[o + 4] += A;
        if (h < 14 && A > 1100 && long / 4 - Math.sqrt(Math.max(long * long / 16 - A, 0)) > 23) cells[o + 5] += A;      // (as wide as no house is)
    }
    // A window about the house itself, as wide as three cells: how much of each it covers.
    const part = (v, to) => { const i = Math.floor(v - 1.5), f = v - 1.5 - i; to[0] = 1 - f; to[3] = f; return i; }, P = [0, 1, 1, 0], Q = [0, 1, 1, 0], s = new Float64Array(K);
    for (const b of of) {
        if (b.ghost || Math.abs(b.ax) > within || Math.abs(b.ay) > within) { out.push(b); continue; }
        const X = w.X(b.ax), Y = w.Y(b.ay), I = part(X / CELL, P) - i0, J = part(Y / CELL, Q) - j0, i = Math.floor(b.ax / cell + U), j = Math.floor(b.ay / cell + V);
        s.fill(0);
        for (let e = 0; e < 4; e++) for (let a = 0, o = K * ((J + e) * n + I); a < 4; a++, o += K) for (let q = 0, k = P[a] * Q[e]; q < K; q++) s[q] += cells[o + q] * k;
        const built = Math.max(s[1], 1), high = s[2] / built;
        b.st = styles[quarterOf({ n: s[0], share: s[1] / (9 * CELL * CELL), mean: built / Math.max(s[0], 1), high, slabs: s[3] / built, tall: s[4] / built, sheds: s[5] / built, small, town, use: i >= 0 && j >= 0 && i < PLOTS && j < PLOTS ? use[j * PLOTS + i] : 0 })];
        b.key = hills(X, Y, 95, 3);
        b.sparse = s[0] < 22 && s[1] / (9 * CELL * CELL) < 0.13;
        b.row = null;
        // (A place of worship and the parts it is drawn in, and any slender tower over low roofs: not flats.)
        b.great = HALLOWED.test(st.name) && (holy.has(b) || b.h > 17 && high < 13 && b.area > 30 && b.h > (!small && /old|village/.test(b.st.quarter) ? Math.max(21, 1.8 * high) : 2.4 * high)
            && (b.area < 160 || (map.pois ?? []).some((p) => p.kind === 'holy' && Math.hypot(b.ax - p.x, b.ay - p.y) < 25 + Math.sqrt(b.area))));
        if (!(b.st.unit && !b.look && b.ax * b.ax + b.ay * b.ay < APART * APART && !(b.min > 0) && !b.on && !b.bears && b.rings.length === 1 && b.rings[0].length < 44 && b.h < 21 && !holy.has(b) && apart(b, boxOf, out))) out.push(b);
    }
    map.buildings = out;
}
/** Where a house of worship is, most often, of stone or brick with tall windows. (Temples and mosques keep their quarter's walls.) */
const HALLOWED = /^(mediterranean|france|britain|alps|iceland|north|america|latin|oceania|aegean|cape)$/;
/** The houses in which the map has a place of worship: whole, and nobody's flats. */
function holyOf({ buildings, pois = [] }) {
    const out = new Set(), at = pois.filter((p) => p.kind === 'holy');
    if (at.length) for (const b of buildings) {
        if (b.area < 90 || b.min > 0) continue;
        const reach = 1.5 * Math.sqrt(b.area) + 30, ring = b.rings[0];
        for (const { x, y } of at) {
            if (Math.abs(b.ax - x) > reach || Math.abs(b.ay - y) > reach) continue;
            let c = false;
            for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if (ring[i + 1] > y !== ring[j + 1] > y && x < (ring[j] - ring[i]) * (y - ring[i + 1]) / (ring[j + 1] - ring[i + 1]) + ring[i]) c = !c;
            if (c) { out.add(b); break; }
        }
    }
    return out;
}
/** How far it is round a house (m). */
function roundOf({ whole, rings: [ring] }) {
    const r = whole ?? ring, n = r.length;
    let round = 0;
    for (let i = 0; i < n; i += 2) round += Math.hypot(r[(i + 2) % n] - r[i], r[(i + 3) % n] - r[i + 1]);
    return round;
}

/** So near (m) rows are taken apart. */
const APART = 520;
const areaOf = (r) => { let s = 0; for (let i = 0, n = r.length; i < n; i += 2) s += r[i] * r[(i + 3) % n] - r[(i + 2) % n] * r[i + 1]; return Math.abs(s) / 2; };
/** Adds the houses of a row to `out`; false where it is none. */
function apart(b, boxOf, out) {
    const ring = b.rings[0], A = areaOf(ring), q = A > 70 && A < 9000 ? boxOf(ring, A) : null, n = q ? Math.round(2 * q.hx / b.st.unit) : 0;
    if (n < 2 || q.fill < 0.8 || q.hy < 2.6 || q.hy > 26) return false;
    const deep = q.hy > 12 ? 2 : 1, mid = q.x * q.ux + q.y * q.uy, off = q.y * q.ux - q.x * q.uy, S = b.seed * 2 ** 31 | 0, row = [q.ux, q.uy];
    const at = (i) => (i <= 0 ? -1e4 : i >= n ? 1e4 : mid - q.hx + (i + 0.36 * (lots(S, i, 1) - 0.5)) * 2 * q.hx / n);
    for (let e = 0; e < deep; e++) {
        const half = deep < 2 ? ring : cut(ring, -q.uy, q.ux, e ? off : -1e4, e ? 1e4 : off);
        for (let i = 0; i < n; i++) {
            const r = cut(half, q.ux, q.uy, at(i), at(i + 1));
            if (r.length < 6 || areaOf(r) < 1) continue;
            // (Heights nobody has measured differ by a storey here and there.)
            const c = { ...b };
            c.rings = [r]; c.whole = undefined; c.area = areaOf(r); c.seed = lots(S, i, 5 + e); c.row = row;
            if (b.storeys) { c.storeys = Math.max(1, b.storeys + [-1, 0, 0, 0, 1][Math.floor(5 * lots(S, i, 9 + e))]); c.h = 0.9 + 3.2 * c.storeys; }
            out.push(c);
        }
    }
    return true;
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
