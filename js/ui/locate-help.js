/**
 * What to do when "Use my location" is refused (ui/location.js shows it). A page cannot open the phone's settings, and a browser that the phone does not let see the location, or that was refused
 * once, says no at once and asks nobody, whatever its own setting says ("Ask"). So this names the switches, for the phone and the browser at hand. Pure.
 *
 * @module ui/locate-help
 */

import { N_ } from '../core/i18n.js';
import { isIos } from './install.js';

/** Browsers inside other apps, which have a location permission of their own and seldom ask for it. */
const EMBEDDED = /FBAN|FBAV|FB_IAB|Instagram|\bLine\/|Zalo|MicroMessenger|BytedanceWebview|musical_ly|Snapchat|Twitter|LinkedInApp|Pinterest/;
/** The name an app has in the phone's settings, by its mark in the user agent; the first that fits. */
const IOS_APPS = [[/GSA\//, 'Google'], [/CriOS\//, 'Chrome'], [/FxiOS\//, 'Firefox'], [/EdgiOS\//, 'Edge'], [/OPX\//, 'Opera GX'], [/OPiOS\/|OPT\//, 'Opera'], [/DuckDuckGo\//, 'DuckDuckGo']];
const ANDROID_APPS = [[/GSA\//, 'Google'], [/SamsungBrowser\//, 'Samsung Internet'], [/EdgA\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox']];
const nameOf = (list, ua, rest) => list.find(([mark]) => mark.test(ua))?.[1] ?? rest;

const ELSEWHERE = N_('This page is open inside another app. Open it in Safari or Chrome to use your location.');
const AGAIN = N_('Then reload this page and tap ‘Use my location’ again.');

/**
 * @param {{userAgent?:string, platform?:string, maxTouchPoints?:number, standalone?:boolean}} [nav]
 * @returns {{text:string, app?:string}[]} what to do, in order: texts to translate, with the name the settings have for this browser (translated too)
 */
export function locateSteps(nav = {}) {
    const ua = nav.userAgent ?? '';
    if (isIos(nav)) {
        const app = nameOf(IOS_APPS, ua, '');
        // (Every browser there says 'Safari/'; the web view of some other app does not, nor does this one on the Home Screen, which goes by Safari's settings.)
        if (!app && (EMBEDDED.test(ua) || (!/Safari\//.test(ua) && !nav.standalone))) return [{ text: ELSEWHERE }];
        const phone = { text: N_('Open Settings › Privacy & Security › Location Services. Switch it on, tap ‘{app}’ and choose ‘While Using the App’.'), app: app || N_('Safari Websites') };
        return app || nav.standalone ? [phone, { text: AGAIN }]
            : [phone, { text: N_('In Safari, tap the button beside the address, then ‘Website Settings’ › Location, and choose Ask or Allow.') }, { text: AGAIN }];
    }
    if (/Android/.test(ua)) {
        const app = nameOf(ANDROID_APPS, ua, '');
        if (app !== 'Google' && (EMBEDDED.test(ua) || /; wv\)/.test(ua))) return [{ text: ELSEWHERE }];
        return [{ text: N_('Switch on Location on the phone. Then open Settings › Apps › {app} › Permissions and allow Location.'), app: app || 'Chrome' },
            { text: N_('Tap the icon beside the address, then Permissions › Location, and allow it for this site.') }, { text: AGAIN }];
    }
    return [{ text: N_('Click the icon beside the address and allow Location for this site. The computer’s own privacy settings can block it, too.') }, { text: AGAIN }];
}
