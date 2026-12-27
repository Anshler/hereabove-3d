/**
 * Snow on the land and ice on the sea through the mean year (docs/ASTRONOMY.md "Snow and sea ice"). data/seasons.png
 * (scripts/build-seasons.mjs) knows half the length of the white season for every degree of the globe: it is white where that
 * is more than the days to, or since, the middle of the season. shaders/earth.glsl.js draws it (SEASON_CHUNK). Pure.
 * @module geo/seasons
 */

/** What the map's 0 and 255 stand for (days): half the season's length, and how far its middle is off the hemisphere's. */
export const HALF_MIN = -45, HALF_MAX = 228, SHIFT_MAX = 48;
const YEAR = 365.25;
/** The middle of the white season (day of the year): the north's land and sea, the south's. */
export const MIDDLE = Object.freeze({ landN: 28, seaN: 66, landS: 212, seaS: 262 });

/** Day of the tropical year, 0…365.25, 0 on 1 January 2001. */
export function yearDay(tMs) {
    const d = (tMs - Date.UTC(2001, 0, 1)) / 86400e3 / 365.2422;
    return Number.isFinite(d) ? (d - Math.floor(d)) * YEAR : 0;
}

/**
 * How many days the middle of the white season is past (negative: still to come), −182.6…182.6, at an instant.
 * @param {number} tMs
 * @param {{x:number, y:number, z:number, w:number}} out the north's land and sea, the south's
 */
export function seasonNow(tMs, out) {
    const d = yearDay(tMs), past = (m) => ((d - m + 1.5 * YEAR) % YEAR) - YEAR / 2;
    out.x = past(MIDDLE.landN);
    out.y = past(MIDDLE.seaN);
    out.z = past(MIDDLE.landS);
    out.w = past(MIDDLE.seaS);
    return out;
}
