/**
 * The layers, sky classes and graphics choices by name: the Display tab (ui/layers.js) shows them all, the shortcuts, the object
 * card, Up now and the toolbar some.
 *
 * @module ui/layer-list
 */
import { N_ } from '../core/i18n.js';

/** Layer switches by meaning: [key, label, keys?, description?, where ('globe' | 'sky' | 'both')]. */
export const LAYER_GROUPS = [
    {
        id: 'beams', title: N_('Beams and labels'),
        items: [
            ['beams', N_('Beams'), ['B'], N_('A line of sight from you to every body'), 'globe'],
            ['ghostBeams', N_('Beams through the Earth'), null, N_('Dashed where a beam passes through the planet'), 'globe'],
            ['sunMoonBeams', N_('Sun and Moon beams'), null, null, 'globe'],
            ['labels', N_('Labels'), null, null, 'both'],
        ],
    },
    {
        id: 'stars', title: N_('Stars'),
        items: [
            ['stars', N_('Stars'), null, null, 'both'],
            ['constellations', N_('Constellation lines'), ['C'], null, 'both'],
            ['constellationNames', N_('Constellation names'), ['Shift', 'C'], null, 'both'],
            ['starNames', N_('Star names'), null, null, 'both'],
            ['milkyWay', N_('Milky Way'), ['Shift', 'M'], null, 'both'],
            ['deepSky', N_('Deep-sky objects'), null, N_('Galaxies, clusters and nebulae as faint smudges at their true size; zoom in to see them'), 'both'],
        ],
    },
    {
        id: 'guides', title: N_('Guides'),
        items: [
            ['ecliptic', N_('Ecliptic'), ['E'], N_('The Sun’s yearly path; planets stay close to it'), 'both'],
            ['eqGrid', N_('Equatorial grid (RA/Dec)'), ['G'], N_('Right ascension and declination of date: the true pole and equinox'), 'both'],
            ['precession', N_('The pole’s 26,000-year circle (precession)'), null, N_('The pole’s 26,000-year circle, the pole of date and the equinox points among the stars'), 'both'],
            ['sunPath', N_('Sun paths and the analemma'), null, N_('Today’s and the solstices’ paths and the noon figure-8 in Sky view; the subsolar figure-8 on the globe'), 'both'],
            ['trails', N_('Path ±6 months'), ['T'], N_('Six months either side, with retrograde loops'), 'both'],
            ['altAzGrid', N_('Horizon grid'), null, N_('Altitude and azimuth when standing on the ground'), 'sky'],
        ],
    },
    {
        id: 'earth', title: N_('Earth'),
        items: [
            ['clouds', N_('Clouds'), null, N_('Illustrative, not live weather'), 'globe'],
            ['atmosphere', N_('Atmosphere'), null, null, 'globe'],
            ['horizon', N_('Horizon disc'), null, N_('Your local horizon with compass ticks'), 'globe'],
            ['footprint', N_('Where it’s up on Earth'), ['O'], N_('Where on Earth the selected body is up'), 'globe'],
            ['subpoints', N_('Overhead points'), null, N_('The spot on Earth directly below each body (always shown on the world map)'), 'globe'],
            ['landscape', N_('Real surroundings'), null, N_('Terrain, buildings, water and roads around you from open map data (needs internet). Heights nobody mapped are estimated; windows, wall colours, lamps and mist are decoration. Rise and set times use the flat horizon'), 'sky'],
            ['weather', N_('Weather'), null, N_('The real weather of the place and moment, forecast or recorded since 1940 (needs internet). Clouds are drawn thinner than they are, so you can still find the planets'), 'sky'],
        ],
    },
    {
        id: 'orbit', title: N_('In orbit'),
        items: [
            ['satellites', N_('Satellites'), null, N_('The ISS, Tiangong, Hubble and bright rocket bodies moving in real time, with their next visible passes'), 'both'],
            ['spacecraft', N_('Spacecraft'), null, N_('Faint radio beams to Voyager 1 and 2, New Horizons and JWST, with the one-way radio time'), 'both'],
            ['meteors', N_('Meteors'), null, N_('Shower radiants near their peak and illustrative meteors; stop the clock near a peak for an hour of them in one picture'), 'sky'],
        ],
    },
];

/**
 * A view's layers by group, and the other view's, in group order. Pure.
 * @param {'globe'|'sky'} view
 * @returns {{groups: [string, string[]][], other: string[]}}
 */
export function layersFor(view) {
    const other = [];
    const groups = LAYER_GROUPS.map((g) => [g.title, g.items.filter((it) => {
        const here = it[4] === 'both' || it[4] === view;
        if (!here) other.push(it[0]);
        return here;
    }).map((it) => it[0])]);
    return { groups, other };
}

/** Bortle's names for classes 1…9. */
export const BORTLE_NAMES = [N_('Excellent dark site'), N_('Typical dark site'), N_('Rural sky'), N_('Rural/suburban transition'), N_('Suburban sky'),
    N_('Bright suburban sky'), N_('Suburban/urban transition'), N_('City sky'), N_('Inner-city sky')];
export const TIER_NAME = { low: N_('Low'), medium: N_('Medium'), high: N_('High'), max: N_('Max') };
