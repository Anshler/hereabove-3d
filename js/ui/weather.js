/**
 * The sky view's weather in words and pictures (geo/weather.js samples): the button by the height control
 * (ui/lift.js) and Up now's note on a clouded night (ui/sky-now.js).
 *
 * @module ui/weather
 */
import { t, N_, dec } from '../core/i18n.js';

/** Dry skies by cloud cover (below each share), finer than codes 0–3. */
const DRY = [[0.1, N_('clear')], [0.35, N_('mostly clear')], [0.65, N_('partly cloudy')], [0.9, N_('mostly cloudy')], [Infinity, N_('overcast')]];
const DRIZZLE = [N_('light drizzle'), N_('drizzle'), N_('heavy drizzle')];
const RAIN = [N_('light rain'), N_('rain'), N_('heavy rain')];
const SNOW = [N_('light snow'), N_('snow'), N_('heavy snow')];
const SHOWERS = [N_('light showers'), N_('showers'), N_('heavy showers')];
const HIGH = N_('thin high cloud');
const ICE = N_('freezing rain'), FOG = N_('fog'), DUST = N_('dust haze'), STORM = N_('thunderstorm'), HAIL = N_('thunderstorm with hail');
/** WMO weather codes. */
const CODES = {
    45: FOG, 48: FOG, 51: DRIZZLE[0], 53: DRIZZLE[1], 55: DRIZZLE[2], 56: ICE, 57: ICE, 61: RAIN[0], 63: RAIN[1], 65: RAIN[2], 66: ICE, 67: ICE,
    71: SNOW[0], 73: SNOW[1], 75: SNOW[2], 77: SNOW[0], 80: SHOWERS[0], 81: SHOWERS[1], 82: SHOWERS[2], 85: SNOW[0], 86: SNOW[2], 95: STORM, 96: HAIL, 99: HAIL,
};
/** Less than this (mm or cm an hour) is not falling: the words say what the picture shows. */
const TRACE = 0.05;

/** The weather in a word or two (English; t() where shown). @param {import('../geo/weather.js').Weather} w */
export function weatherWords(w) {
    const wet = w.rainMmH >= TRACE, snow = w.snowCmH >= TRACE;
    const named = CODES[w.code];
    if (w.visM != null && w.visM < 2000 && w.humidity < 0.5 && !wet && !snow) return DUST;      // (no service has a code for it here)
    if (named && (w.code < 51 || w.code >= 95 || wet || snow)) return named;
    if (snow) return SNOW[w.snowCmH < 1 ? 0 : 1];
    if (wet) return RAIN[w.rainMmH < 2.5 ? 0 : 1];
    // What hides the sky is the low and the middle cloud. Under the high one alone, whole as it may be, the Sun throws shadows: no such sky is overcast.
    const { low, mid, high } = w, known = [low, mid, high].every(Number.isFinite), thick = known ? 1 - (1 - low) * (1 - mid) : w.cloud;
    if (known && thick < 0.35 && high >= 0.5 && w.cloud >= 0.5) return HIGH;
    const share = known ? Math.min(w.cloud, thick + 0.5 * (1 - thick) * high) : w.cloud;
    return DRY.find(([less]) => share < less)[1];
}

/** The picture for it (ui/icons.js). @param {import('../geo/weather.js').Weather} w @param {boolean} [night] the Sun is down */
export function weatherIcon(w, night = false) {
    const words = weatherWords(w);
    if (words === STORM || words === HAIL) return 'wx-storm';
    if (words === FOG || words === DUST) return 'wx-fog';
    if (SNOW.includes(words)) return 'wx-snow';
    if (words === ICE || [DRIZZLE, RAIN, SHOWERS].some((l) => l.includes(words))) return 'wx-rain';
    return words === DRY[0][1] || words === DRY[1][1] ? (night ? 'wx-night' : 'wx-clear') : words === DRY[2][1] || words === HIGH ? (night ? 'wx-partly-night' : 'wx-partly') : 'wx-cloud';
}
/** The picture for a weather to taste (core/weather-taste.js TASTES). @param {string} id @param {boolean} [night] */
export const tasteIcon = (id, night = false) => ({ clear: night ? 'wx-night' : 'wx-clear', broken: night ? 'wx-partly-night' : 'wx-partly', overcast: 'wx-cloud', rain: 'wx-rain', storm: 'wx-storm', snow: 'wx-snow', fog: 'wx-fog' })[id] ?? 'live';

/** The line under its name: '9 °C · 80% cloud', '9 °C · imagined'. @param {import('../geo/weather.js').Weather} w */
export function weatherDetail(w) {
    const v = { temp: dec(Math.round(w.tempC) || 0).replace('-', '−'), n: Math.round(w.cloud * 100) };
    return w.kind === 'imagined' ? t('{temp} °C · imagined', v) : w.kind === 'forecast' ? t('{temp} °C · forecast', v) : t('{temp} °C · {n}% cloud', v);
}

/** '9 °C · light rain · 80% cloud', and '· forecast' for the future, '· imagined' for weather to taste. @param {import('../geo/weather.js').Weather} w */
export function weatherText(w, short = false) {
    const v = { temp: dec(Math.round(w.tempC) || 0).replace('-', '−'), sky: t(weatherWords(w)), n: Math.round(w.cloud * 100) };
    if (w.kind === 'imagined') return t('{temp} °C · {sky} · imagined', v);
    if (short) return t('{temp} °C · {sky}', v);
    return w.kind === 'forecast' ? t('{temp} °C · {sky} · {n}% cloud · forecast', v) : t('{temp} °C · {sky} · {n}% cloud', v);
}

/**
 * What the button says while there is no weather: its name and the line under it (a clear sky is shown then).
 * @param {string} reach core/weather-taste.js weatherReach @param {boolean} shown the weather layer is on
 * @returns {[string, string]}
 */
export function noWeather(reach, shown) {
    if (!shown) return [t('Weather'), t('not shown')];
    return reach === 'ahead' ? [t('No forecast yet'), t('shown clear')] : reach === 'before' ? [t('No record'), t('shown clear')] : [t('Weather'), ''];
}

/** Clouds, rain or fog stand between the eye and the sky. @param {import('../geo/weather.js').Weather|null|undefined} w */
export const hidesSky = (w) => !!w && (Math.max(w.low, w.mid) >= 0.7 || (w.visM ?? 1e9) < 900);

/**
 * Up now's note when clouds hide the night's stars, else ''. High cloud alone is thin: the bright ones show.
 * @param {import('../geo/weather.js').Weather|null} w
 * @param {number} sunAltDeg
 */
export function cloudNote(w, sunAltDeg) {
    if (!w || !(sunAltDeg < -6)) return '';
    if (Math.max(w.low, w.mid) >= 0.7) return t('Cloudy: most stars are hidden');
    return w.cloud >= 0.7 ? t('High cloud: faint stars are hidden') : '';
}
