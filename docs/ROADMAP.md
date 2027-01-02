# Roadmap: v2.1 "breathtaking"

Tracker for the improvement programme that came out of the November 2026 review. Seven reviewers
(globe, sky view, bodies, camera, interface, performance, astronomy) audited the code; an adversarial
verifier checked every proposal against the code and the hard rules, then a completeness critic
looked for gaps. 104 ideas were proposed and 103 survived, many with corrected scope.

- **Details for every item** (pitch, current state with file:line, proposal, the verifier's
  corrections, risks): [roadmap/IDEAS.md](roadmap/IDEAS.md), searchable by id.
- **The verifier's corrections override the original proposal** where they disagree.
- **Branch:** `v2.1-breathtaking`.

## How to continue

1. Pick the first `todo` item in the lowest phase, and read its entry in IDEAS.md.
2. Implement it under the rules in CLAUDE.md and docs/ARCHITECTURE.md.
3. Run `npm test`, `npm run size` and `npm run smoke`. Take a `--gpu` screenshot for visual work.
4. Set the status here (`done` with the commit, or `dropped` with the reason) and add a line to the log.

Status values: `todo` · `wip` · `done` · `dropped`. Impact is 1–5 after verification.
Effort: S < ½ day, M ≈ 1–2 days, L ≈ 3–5 days, XL > 1 week.

## Phase 0: Bug sweep & quick wins

Verified defects with repros, plus small polish. Do these first; several later items depend on them (eclipse geometry, label policy).

| Status | ID | Item | Impact | Effort | Notes |
|---|---|---|---|---|---|
| done | `eclipse-geometry-mismatch` | Bug: sky view uses three inconsistent eclipse geometries (drawn totality ~35 s late, sky darkening ~17 s early) | 4 | S | b5954ff. |
| done | `umbra-radius-bug` | Bug: the globe's umbra is drawn ~19% too narrow (constant solar radius in two shaders) | 2 | S | b5954ff. |
| done | `totality-star-budget` | Bug: totality shows stars to mag 5.7 (the Praesepe cluster) instead of planets and first-magnitude stars | 3 | S | b5954ff (limit set in magnitudes, 2.0 at totality). |
| done | `bug-skylink-return-pose` | Bug: shared sky-view links send 'Globe' to a random spot | 3 | S | db6a9ff. |
| done | `bug-event-jump-double-flight` | Bug: event jumps from sky view fly away, then back, in two sequential moves | 2 | S | db6a9ff. |
| done | `bug-center-behind-camera` | Bug: 'Center' and double-click-to-fly put the body behind the camera | 3 | S | db6a9ff (anti-body framing; 'View from <body>' kept as its own action). |
| done | `bug-eclipse-visibility-single-instant` | Bug: eclipse visibility is judged at a single instant, so a total eclipse below the horizon is billed 'visible here' | 2 | S | 0e459de. |
| done | `below-label-mismatch` | Bug: body label says 'below horizon' while its beam is drawn above (refraction/limb mismatch) | 2 | S | 188585f. |
| done | `deeplink-opens-details` | A shared link with a selected body opens on the wrong tab, and the phone strip doesn't scroll to it | 2 | S | ac4128a. |
| done | `timebar-truncation` | Time-bar truncation: the phone date loses its year by 1 px, and the desktop zone chip cuts the city | 2 | S | ac4128a. |
| done | `mobile-no-aa` | Bug: phones (medium tier) render with no anti-aliasing at all | 3 | S | Also covers `mobile-fxaa-final-pass`. ef5633e (FXAA in the final pass). |
| done | `tier-consistency` | Bug: different weather per tier, and a dirty low-tier ocean mask | 2 | S | bea6624. |
| done | `low-tier-texture-diet` | Texture diet: the Low tier's '2K' day map is larger than the 4K one; ship a 2K night map, re-encode, and add WebP variants | 3 | M | bea6624 (derived 2k WebP via scripts/build-textures.mjs). Follow-ups: Moon to WebP (about −160 KB per tier), WebP 4k twins, 4:2:0 night-light colour. |
| done | `battery-twinkle-cap-and-idle-park` | Battery: cap twinkle-only rendering at 30 Hz and park the rAF loop when nothing changes | 3 | S | ef5633e (twinkle only while stars show, ≤30 Hz). Optional follow-up: park rAF when idle. |
| done | `daylight-label-policy` | Daylight label policy: no names for stars you cannot see, and no dark embossed halos on a bright sky | 3 | S | Also covers `daylight-label-hygiene`. 188585f. |
| done | `timelapse-layout-thrash` | Fix the time-lapse layout thrash: the scrubber and view-insets force two synchronous layouts every frame | 2 | S | ac4128a. |
| done | `governor-measures-work-not-cadence` | Governor: measure frame work (CPU + GPU timer queries) instead of rAF cadence. Stop downgrading capable GPUs under 30 Hz caps, and learn to step up | 3 | M | ef5633e (cadence-aware budget, learned tier persisted). |
| done | `bug-eqgrid-j2000` | Bug: the equatorial grid is drawn in the J2000 frame, 5.2–5.5° off the true celestial pole at the ends of the time range | 2 | S | 0e459de (grid of date). |
| done | `low-sun-white-disc` | Fix the cream-white sunset Sun: redden Preetham's forward lobe and keep the disc above its sky | 3 | S | 0e459de. |
| done | `label-reticle-offsets` | Keep labels outside discs and reticles; fix the eclipse reticle hugging the Moon | 3 | S | 188585f. |
| done | `sky-zoom-to-cursor` | Sky view: zoom toward the cursor or pinch centre, double-click to centre | 2 | S | db6a9ff. |
| done | `orbit-hierarchy` | Orbit-view hierarchy: beams thin with zoom, selection keeps its colour, constellation lines recede | 2 | S | 188585f. |

## Phase 1: Eclipse 2027

The 2 Aug 2027 total solar eclipse (Luxor, 6 m 25 s) as the signature moment. Needs eclipse-geometry-mismatch first.

| Status | ID | Item | Impact | Effort | Notes |
|---|---|---|---|---|---|
| done | `eclipse-local-circumstances-and-framing` | Eclipse quick win: contact times, totality duration and a jump that actually frames the eclipse | 4 | S | Also covers `eclipse-framing-moon-scale`. 92a8599 (contacts C1–C4 and U1–U4 in events; jumps land at C2 − 20 s, 5°, playing). The magnifier option was skipped. |
| done | `eclipse-path-of-totality` | Path of totality on the globe, with cities in the path and 'move me into the path' ★ | 4 | L | Also covers `eclipse-shadow-story`. 92a8599 (pure path + worker op + citiesInPath + standInPath) and 26d7d28 (globe ribbon, umbra marker, 30-min ticks). Matches NASA: 2027-08-02 greatest 25.49N 33.19E, 261 km. |
| done | `totality-sequence` | Totality from the ground: structured corona, Baily's beads, diamond ring, prominences, shadow bands ★ | 5 | L | Also covers `totality-spectacle`. a427a84 (Baumbach corona, streamers, plumes, chromosphere, prominences, CPU Baily's beads, diamond ring, 360° horizon ring). Illustrative in detail. |
| done | `eclipse-companion` | Eclipse Companion: a countdown and contact-timeline HUD for local eclipses (ready for 2 Aug 2027) ★ | 4 | M | 5f2e302 (HUD: countdown, contact track, Play the eclipse, Jump to C2 − 20 s, Stand in the path; lunar variant; text mode). |
| done | `eclipse-shadow-chase` | Ride the Moon's shadow: eclipse chase with the path of totality drawn live ★ | 5 | L | 26d7d28 (actions.chaseEclipse: rig.follow in low orbit, ~40 s across the path). |
| done | `eclipse-aware-pin` | Eclipse-aware pin: get out of the umbra's way and mark the racing shadow | 3 | M | 26d7d28 (pin and beam roots clear around the umbra). |

## Phase 2: Sky view 2.0

Fill the empty ground, make night and twilight physically right.

| Status | ID | Item | Impact | Effort | Notes |
|---|---|---|---|---|---|
| done | `procedural-landscape` | Ground 2.0: a per-place horizon silhouette, sea horizons with a moon-glitter path, and sky-lit land ★ | 4 | L | a64d96d (js/geo/horizon.js per-place profile, rooftops/trees/sea sectors with glitter; one profile drives flare, picking and labels; layer 'd'). |
| done | `twilight-lit-ground` | Quick win: the ground stays visible through civil twilight and moonlight, and portrait framing shows less of it | 3 | S | a64d96d. |
| done | `real-sky-brightness` | 'Your real sky': moonlit sky plus light pollution estimated from the shipped night-lights map, with a Bortle slider ★ | 4 | L | 94afa61 (js/astro/skyglow.js: KS91 moonlight, Walker's law from cities.json, Bortle/SQM, Settings 'Sky darkness', sky= in URL). |
| done | `human-vision-rendering` | Night that looks like night: a human-eye vision model with the Purkinje shift, rod desaturation and dark adaptation | 3 | M | 94afa61 (subtle mesopic desaturation in sky view). |
| done | `sky-view-refraction` | Draw refraction in sky view: the Sun is hidden at the official sunset, and low discs never flatten | 3 | M | a64d96d (drawn refraction; upper limb on the horizon at the official sunset). |
| done | `procedural-flare` | Procedural lens flare: clean aperture ghosts instead of muddy textured discs (and −68 KB) | 2 | M | 94afa61 (procedural ghosts and starburst; lens-flare textures dropped). |
| done | `zodiacal-light-airglow` | Zodiacal light, gegenschein and true-colour airglow for dark skies | 2 | M | 94afa61 (medium+). |
| done | `chromatic-scintillation` | Chromatic scintillation for bright low stars (Sirius flashing colours on the horizon) | 2 | S | 94afa61 (high/max). |
| todo | `physical-sky-lut` | Physically based atmosphere (Hillaire 2020 LUTs) with the Moon's umbra inside the air ★ | 4 | XL | Deferred 2026-11-04: highest cost, and the tuned Preetham + skyglow look is now good; if done, high/max only. |

## Phase 3: Planets that are planets

One planet impostor shader drives beam-end medallions, the body card and a telescope zoom.

| Status | ID | Item | Impact | Effort | Notes |
|---|---|---|---|---|---|
| done | `galilean-moons` | Jupiter's four Galilean moons, live from AE.JupiterMoons | 3 | M | 772a1a2 (js/astro/moons.js; transit/shadow flags; checked against the 2015-01-24 triple shadow transit). |
| done | `body-card-moons-rings-libration` | Details card: Jupiter's moon line-up, Saturn's ring tilt and the Moon's libration (works in text mode) | 2 | S | Also covers `eyepiece-portraits`. 772a1a2 (ui/eyepiece.js portraits: textured Moon with libration, Jupiter + moons, Saturn's rings and edge-on dates, phases; text mode). |
| done | `planet-impostor-medallions` | Real planets at the end of every beam: phase-correct mini-globes with Saturn's rings at today's tilt ★ | 4 | L | 772a1a2 (render/planets.js + shaders/planets.glsl.js shared impostor; magnified, schematic bands). |
| done | `sidereal-tracking` | Star-lock and body tracking in sky view ("the Earth turns, not the sky") ★ | 4 | M | 828f82a (track body / lock to stars, trk= in URL, K shortcut, Track chip). |
| done | `telescope-zoom` | Telescope zoom in sky view: dive from the whole sky into Jupiter and its moons ★ | 4 | XL | Also covers `eyepiece-mode`. 828f82a (FOV floor 0.2°, per-frame snapshot below 2°, true-size impostors, Galilean discs + shadows, aperture gain, Telescope button). Not done: CSS field stop and ×N label. |
| done | `retrograde-timelapse` | Retrograde loop as a time-lapse composite: weekly planet images that swell toward opposition ★ | 3 | M | 828f82a (10-day planet images sized by diameter and magnitude, 'Brightest · date' tag). |

## Phase 4: Living Earth

Globe photorealism.

| Status | ID | Item | Impact | Effort | Notes |
|---|---|---|---|---|---|
| done | `sculpted-clouds` | Sculpted clouds: relief, self-shadow, thickness and silver linings from the existing cloud map ★ | 4 | M | da679f0. |
| done | `moonlight-moonglint` | Real moonlight on the night side, plus a silver moonglint on dark oceans | 3 | S | da679f0. |
| done | `close-zoom-lights` | Close-zoom city lights: bicubic filter, sub-texel light grain, restored highlights | 3 | S | da679f0. |
| done | `aurora-oval` | Physically placed auroral ovals with volumetric curtains ★ | 4 | L | da679f0 (js/astro/geomag.js IGRF dipole + Starkov ovals; face-on term all tiers, limb curtains high/max; Settings 'Aurora activity', au= in URL; no live data). |
| todo | `orbital-horizon-view` | Orbital horizon view (ISS cupola mode): tilt the camera at low altitude ★ | 4 | L | Also covers `tilt-on-zoom-horizon`. |
| todo | `ozone-twilight-limb` | Ozone absorption in the atmosphere model: the blue band above the orbital sunset | 2 | S | Skipped in Phase 4: touches the shared ATMO_MODEL and the tuned sunset ring. |
| todo | `ocean-glint-wind` | A sunglint with texture: wind-roughness field, calm lee wakes, Fresnel sky sheen | 3 | M |  |
| todo | `seasonal-earth` | Seasonal Earth: NASA Blue Marble monthly surfaces crossfaded by simulated date ★ | 3 | L |  |
| todo | `living-weather` | Living weather time-lapse: zonal-wind flow-map advection instead of a rigid cloud spin | 2 | M |  |
| todo | `detail-tiles` | Close-zoom detail tiles (clipmap-lite) for the day and night maps | 2 | L | Also covers `zoom-streamed-8k-earth`. |

## Phase 5: Camera, storytelling & sharing

| Status | ID | Item | Impact | Effort | Notes |
|---|---|---|---|---|---|
| done | `lighten-stacking-exposure` | Long-exposure 'lighten' stacking: star trails and a real analemma photo ★ | 4 | M | 1515699 (Expose: Star trails / Analemma / Free presets, AccumPass, clock strideMs, Save image). |
| done | `sky-postcard` | Sky Postcard: share the current view as a designed image, not just a link ★ | 4 | M | 1515699 (Share → Postcard: 1080×1350 / 1200×630 / 1080×1920 rendered at size, typographic band, navigator.share). |
| done | `guided-tours` | Guided tours: "Tonight from here", "A year in a minute", the 2027 eclipse, and an ambient mode ★ | 4 | L | 93b54eb (Tonight from here, A year in a minute, Eclipse 2027, Ambient; #tour=; restores state; text mode). |
| done | `earthrise-vantage` | Vantage points: Earthrise from the Moon, and the DSCOVR view from L1 ★ | 4 | L | b57fde1 (View from L1 with the eclipse shadow on the disc; Earthrise from 150 km lunar orbit; vt= in URL). |
| done | `ar-sky-pointing` | Point your phone at the sky: compass-driven Sky view, off-screen pointers and wake lock ★ | 4 | L | d33ce37 (off-screen edge chips on all devices; 'Point at the sky' on phones with Align calibration, wake lock, auto-stop). |
| done | `intro-preroll-matchcut` | Intro: let the opening breathe, and match-cut from the loader's globe | 2 | S | 93b54eb (pre-roll done; loader match-cut partial). |
| done | `fast-time-star-streaks` | Velocity streaks to stop star strobing in fast time | 2 | M | 981a870 (render/streaks.js; subtle, reduced-motion aware, off on low). |
| done | `timelapse-video-export` | Record a time-lapse: deterministic 1080p or vertical video with labels and a date stamp burned in | 3 | L | 981a870 (Share → Video: deterministic frames, WebCodecs + in-repo MP4 muxer, MediaRecorder fallback; presets A day / Star trails / Eclipse chase). |
| done | `globe-to-map-morph` | Unroll the globe: an animated globe-to-world-map morph with the terminator, twilight bands, sub-body points and tides ★ | 3 | L | a6d1e37 (M or vantage menu; view=map, cam=m:; twilight contour lines; sub-body dots; map picking). |
| done | `orrery-zoom-out` | Powers of ten: zoom out until the beams become lines across the solar system ★ | 4 | XL | f2087a9 (zoom past 150 R into a linear-scale solar system; beams become Earth→planet lines; integrated with map, aiming, recorder). |
| done | `two-observers` | Same sky, two places: a second pin whose beams converge on the Moon | 3 | L | a6d1e37 (observer2 via 'Compare with…', loc2/n2/tz2 links; beams converge on the Moon; side-by-side Sky panel). |
| todo | `sky-soundscape` | Hear the sky: a generative, spatial soundscape that goes silent at totality | 2 | M | Skipped in batch 2 (optional). |
| done | `idle-supersampling` | Progressive supersampling when idle: render-on-demand's spare frames turned into perfectly anti-aliased stills | 2 | M | 981a870 (Halton-jittered progressive average when settled; medium 8 / high+max 16 samples; off on low). |
| done | `angle-ruler-and-fists` | Find it in the real sky: an angle ruler plus 'fists at arm's length' guidance | 3 | M | d33ce37 (A-key ruler with fists; body card 'Find it' line, text mode too). |

## Phase 6: Time machine & sky content

Use the 1000–3000 range and the unused Astronomy Engine APIs.

| Status | ID | Item | Impact | Effort | Notes |
|---|---|---|---|---|---|
| done | `events-breadth-unused-ae` | More real events from unused Astronomy Engine searches: Antares/Pleiades occultations, Venus at greatest brilliancy, transits, perigee, ring-plane crossing | 3 | M | 612b08e (occultations, Venus brilliancy, transits, perigee/supermoons, ring-plane crossings). |
| done | `historic-skies` | History's skies: guest stars of 1006, 1054, 1572 and 1604, Julian dates before 1582, a Moments library and 'the sky you were born under' ★ | 4 | M | 0d6f438 (Julian calendar before 1582, guest stars 1006–1604, Moments library, 'sky you were born under'). |
| done | `analemma-sun-path` | Analemma and Sun-path diagram in sky view, plus the subsolar figure-8 on the globe | 3 | M | 612b08e (layer 'y': today/solstice/equinox paths, noon analemma, subsolar figure-8). |
| done | `visibility-year-planner` | 'Best time to observe X': a 12-month planet visibility chart | 3 | M | 612b08e (body-card 12-month chart, text mode). |
| done | `meteor-showers` | Meteor showers: radiants, peak events with Moon interference, and live meteors in sky view ★ | 3 | L | 612b08e (13 IMO showers with validity years, radiants, live meteors medium+, layer 'w'). |
| done | `star-info-light-time` | Tap any star: name, Bayer designation, distance and 'the light you see left in 1476' | 3 | L | 0d6f438 (tap any star: designation, distance, 'the light left in …'). |
| done | `time-machine-sky` | Time-machine sky: star proper motion, pole of date, precession circle and the drifting equinox | 2 | M | 0d6f438 (proper motion, pole of date, precession circle; layer 'r'). |
| done | `deep-sky-objects` | Deep-sky objects: the Messier catalogue and southern showpieces as procedural, true-size sprites ★ | 3 | L | 0d6f438 (110 Messier + 30 showpieces, procedural true-size sprites; layer 'x'). |
| done | `max-deep-stars` | Max tier: deeper star catalogue to about magnitude 8 (d3-celestial stars.8.json, 5.4 MB), lazy-loaded and merged into the GPU arrays | 3 | M | Skipped by the max-tier agent as a detour: needs a build script, lazy decode/merge and a photometry check. 0d6f438 (max only: 36,367 extra Hipparcos stars to V 8.0, data/stars8.json lazy). |
| done | `comets-halley-1066` | Historic and great comets with physical tails: Halley 1066/1456/1910/1986/2061, Hale–Bopp, NEOWISE ★ | 3 | XL | 0d6f438 (Halley 1066/1456/1910/1986/2061 from JPL elements, ion + dust tails). |
| done | `human-emissaries` | Beams to humanity's emissaries: Voyager 1 and 2, New Horizons and JWST, with 'a message sent now arrives tomorrow' | 4 | L | 0d6f438 (Voyager 1/2, New Horizons, JWST radio beams, light time, DSN station; layer 'v'). |
| done | `live-satellites` | The ISS and bright satellites: a beam that visibly moves at 1x, with real pass predictions ★ | 4 | L | 5dac108 (ISS, Tiangong, HST + 3 bright stages; SGP4 vs Vallado vectors; passes list + Watch; TLEs refreshed at deploy, layer 'i'). |
| done | `stand-on-mars` | Stand on Mars: a Mars observer with a butterscotch day, a blue sunset and Earth as the evening star ★ | 4 | XL | 865c9af (phase 1: sky view from Jezero; Mars clock in sols/LMST; Phobos/Deimos as 'moon:' extras; Earth + Moon as the evening star; host=mars). Phase 2 (globe/almanac on Mars) not done. |

## Phase 7: Interface, performance & engineering

| Status | ID | Item | Impact | Effort | Notes |
|---|---|---|---|---|---|
| done | `tonight-planner` | Tonight planner: a dusk-to-dawn visibility chart, with countdowns and sparklines in Sky now | 3 | M | b198b27, d81f643. The series comes from tonight() itself (no extra AE calls); the chart now sits in Up now's Charts card. |
| done | `sky-dome-chart` | All-sky dome chart: a live planisphere at the top of Sky now and the hero of text mode ★ | 3 | M | be853f2, 5314967. Late-bound services.catalog(); text mode fetches sky.json lazily instead of an embedded star list. |
| done | `event-glyphs-and-ics` | Event glyphs that show the event, and 'Add to calendar' (.ics) offline | 2 | S | f7b17ea, 9391e66, 38c2eef. Inline SVG glyphs; share sheet on touch, download on desktop; eclipse bundle. |
| done | `first-run-touch-onboarding` | Touch-aware first run: gesture tips, a 3-step coach mark, an intro caption and an Install button | 3 | M | 2367cf5, 620d71d, dc454a0, cbabc51. Install dialog and iOS hint unverified on real devices. |
| done | `night-vision-mode` | Night-vision red mode with a screen wake lock for real observing | 2 | S | ffb5eac, ec50f4c. CSS filter-function chain (exact in Chrome; Safari/Firefox unverified); Shift+N; one shared wake lock. |
| done | `sky-ribbon-scrubber` | Sky-ribbon scrubber: true sky colours, Moon and selected-body bands, fling and haptics | 2 | M | 311a3cb. Fling and haptics dropped (verifier). Also fixed the scrubber's sunSeries reply never landing. |
| done | `picker-place-preview` | Location picker that previews each place's sky: local time, day or night, Moon up | 2 | S | d40c6db, ca670f0. From the snapshot's sub-points; no new astro module. |
| done | `i18n-a11y-readiness` | i18n and accessibility readiness: a string table, Intl-driven dates, Vietnamese first, and contrast and transparency modes | 2 | L | a11y: cda1cf4, 6a8963d. i18n: b037c4b…4f3c14c (English-keyed js/core/i18n.js, data/i18n/vi.json fetched on demand, #lang=, Intl dates/numbers, the table posted to the worker, inline loader in Vietnamese). Open: city names are English data. |
| done | `instant-earth-progressive-textures` | Instant Earth: 15 KB preview textures, early tier-aware preloads, and a sharpen-in instead of a flat blue ball ★ | 3 | L | 454bf5a, 94252b0, 7f53cd1, 7b2ef01. Text mode no longer downloads three.js. |
| done | `boot-critical-path-diet` | Boot diet: remove about 0.6 s of main-thread blocking behind the loader (GL probe, a 399 ms upload, shader-error readbacks, per-chunk redraws) | 2 | S | 454bf5a (upload gate after compile, onProgress invalidates on done/error). checkShaderErrors kept on (measured no gain); probe-context reuse not done. Re-measure on a real GPU. |
| done | `sw-atomic-updates-offline-ci` | Service worker 2.0: content-hashed versions, atomic precache, a 'new version ready' toast, and an offline-reload smoke test in CI | 3 | M | e8dba3d, d8d88d9, 9e9a034. |
| done | `regression-gates-ci` | Visual-regression goldens and performance budgets in CI, using the zero-dependency PNG decoder the repo already has | 3 | M | bfa2901, 3b20705, 84df306. Count-based perf gates run in CI now. Goldens: run Actions → CI → 'Render goldens' once and commit the artifact into test/golden/; until then the compare step skips with a notice. |
| done | `hitch-free-tier-switch` | Hitch-free tier switches: compile the next tier's shader variants and upload its textures before swapping | 3 | M | ea1d251, d65e2ac, 5795e55, 2940d40. The KHR_parallel_shader_compile path is unexercised here (SwiftShader): re-measure on a GPU. |
| done | `context-loss-backoff-and-diagnostics` | Memory-pressure-aware context-loss recovery, warning-free restore, and a 'Copy diagnostics' button | 2 | S | 5a9365d, da826a3, 4020003. |
| dropped | `ktx2-gpu-compressed-textures` | GPU-compressed textures (KTX2/Basis, vendored from three r170): about 6-8x less VRAM, no upload freezes, fewer context losses on phones ★ | 2 | L | Transcoder not vendored (verifier: ~0.5 MB, ETC1S no smaller than today's JPEGs, the freeze claim refuted). The cheaper memory win shipped instead: 2280e23 closes decoded bitmaps and re-fetches them on restore. Revisit if diagnostics show phones losing the context. |
| done | `max-tier` | Max quality tier: manual, no size budget (8K Earth day/night/clouds, 4K Moon, full DPR, max MSAA/anisotropy, full-res bloom) ★ | 4 | M | Owner request 2026-11-04. Merge after fd4dbbc. Heavy future effects belong on max. |
| done | `ui-redesign` | Whole-interface redesign: one labelled toolbar, five tabs by intent, a Time popover, mode chips, folding Display ★ | 4 | L | Owner request 2026-11-05 ("dense and complex; complex is fine but it has to be intuitive"). Spec, scores and deviations: [roadmap/UI-REDESIGN.md](roadmap/UI-REDESIGN.md). b048021…e531e1e. |

## Dropped at review

- `true-light-time-pulses`: Light-time pulses that mean something: true speed of light on the Moon beam, distance-coded elsewhere (rejected by the verifier; see IDEAS.md).

## Log

- 2026-11-03: Review run; tracker created.
- 2026-11-04: Phase 0 complete (22 items). Seven worktree groups, each reviewed; three blocking findings fixed
  (Moon framing on phones, governor stall votes, low-tier islands). Merged into v2.1-breathtaking: npm test (457), size,
  smoke, smoke:mobile, text mode and vendor --check pass. Totality star gating unified on exposure.stars. Minor follow-ups
  from review, not yet done: a lunar-eclipse jump lands mid-eclipse when the Moon is up only near U1/U4; partial solar
  eclipse titles still quote the peak obscuration when the peak is below the horizon; the keyboard help still says
  'Equatorial grid'; 375 px phones can clip the date by 2–3 px while 'Timelapse' shows; the daytime label style also
  applies to trail month ticks. graphify not yet rebuilt.
- 2026-11-04: Phase 1 (Eclipse 2027) complete: foundation and totality visuals in parallel, then path render/chase and
  the companion HUD (≤ 3 agents at a time). Merged at 5f2e302; npm test (511), size, smoke, smoke:mobile and text mode pass.
  Tier budgets raised to low 3.5 / medium 4.35 / high 5.55 MB (about 130 KB of new JS); headroom is now ~30–60 KB per tier,
  so Phase 2+ needs either lazy loading or another re-baseline.
- 2026-11-04: Eclipse review (Phase 0 core + Phase 1): contacts match AE within 5 ms, paths within ~2 % of NASA. Fixed
  9784110 (chase focus kind) and the chase's leftover timelapse range + ribbon retry after a failed request. Open minor items:
  Play/reverse during the chase's 1.5 s hold at greatest eclipse; event contact times are shown in the observer's zone and
  don't refresh on a 12/24 h toggle (same as 'tonight'); the brown lunar disc at the diamond ring is bloom (by design).
- 2026-11-04: Max quality tier merged (owner request): manual only, pinned against the governor, no size budget (max is
  ~20.7 MB; staged-site budget raised 12 → 32 MB). low/medium/high budgets unchanged. CLAUDE.md updated (four tiers).
- 2026-11-04: Phase 2 (Sky view 2.0) merged: landscape + twilight ground + refraction (a64d96d) and night-sky brightness,
  vision, zodiacal light, scintillation, procedural flare (94afa61). npm test (552), size, smoke, smoke:mobile, text mode pass.
  Budgets now low 3.6 / medium 4.4 / high 5.6 MB. physical-sky-lut deferred in favour of Phases 3–4.
- 2026-11-05: Phases 3 (planet shader, Galilean moons, eyepiece card) and 4 (aurora, moonlight, close-zoom lights,
  sculpted clouds) merged at da679f0; npm test (584), size, smoke, smoke:mobile, text mode pass. Budgets low 3.72 / medium 4.47 /
  high 5.7 MB — high is near the spec's 6 MB hard line, so new code should lean on lazy loading. The telescope agent hit
  the usage limit with no work saved; restarted from da679f0.
- 2026-11-05: Telescope/tracking merged at 828f82a; npm test (594), size, smoke, smoke:mobile, text mode pass. Budgets low 3.76 /
  medium 4.52 / high 5.73 MB (high has ~3 KB headroom under its budget, 0.27 MB under the 6 MB hard line).
- 2026-11-05: Review of Phases 2–4 + max (3 lens reviewers, 1 fixer): 14 findings, 3 blocking; 12 fixed (46b4515 aurora
  limb shell miss test, 76b74a8 star-lock at the pole, 858cb40 zodiacal light from Leinert Table 17, plus 9 minor fixes up to
  f0545b2); npm test (600), size, smoke, smoke:mobile pass. Open follow-ups: (1) Auto Bortle under-estimates rural towns —
  cities.json has only 1,621 large cities; needs a light-pollution raster or a denser town list (max-only data is fine);
  (2) leaving max keeps the 8K maps on the GPU — needs a texture-store release() and rebinding. High tier has ~1.4 KB of
  budget headroom and is 0.27 MB under the 6 MB hard line: new features should lazy-load or live on max.
- 2026-11-05: graphify code graph rebuilt (3662dc1, AST only: 2,502 nodes, 101 communities). Doc semantics pending: run
  /graphify . --update (LLM) when convenient. Next up: Phase 5 (camera, storytelling & sharing) — lazy-load new UI/render
  code (high tier is at its 6 MB ceiling), starting with lighten-stacking-exposure, sky-postcard and guided-tours.
- 2026-11-05: Owner raised the high tier's limit to 8 MB (budget and hard line); low and medium keep their budgets and the
  6 MB line. Shared JS still counts on every tier, so new code raises low/medium budgets deliberately per feature.
- 2026-11-05: Phase 5 batch 1 merged at b57fde1 (capture, tours, vantage); npm test (647), size, smoke, smoke:mobile, text
  mode pass. Budgets low 4.0 / medium 4.76 MB (high 5.92 of 8). main.js now has one drawnLayers(state) for both the vantage
  and long-exposure layer rules.
- 2026-11-05: Phase 5 batch 2 — skyi, quality and views merged at a6d1e37 (npm test 702, size, smoke, smoke:mobile, text mode pass;
  low 4.20 / medium 4.96 / high 6.18 MB). The orrery branch conflicted in 17 files with the map/aiming/recorder work, so
  its merge was aborted and handed to a single integration agent (wip/p5-orrery-merged from a6d1e37).
- 2026-11-05: Orrery integrated and merged at f2087a9; npm test (720), size, smoke, smoke:mobile, text mode pass. Budgets low
  4.41 / medium 5.19 / high 8 MB (measured 4.30 / 5.05 / 6.27). Phase 5 review next.
- 2026-11-05: Phase 5 review (3 lens reviewers + 1 fixer): 16 findings (9 blocking), all fixed in 50633c0..e6ed0cf —
  idle supersampling now idles under Earth-lock, exposure resets on view-offset changes, orrery Esc/Globe at 110–150 R,
  orrery labels/picking on phones, Moon orbit re-sampling, tours restore map/system/vantage and own their Esc, Show both
  beams stays on the globe, mobile HUD stacking, live system links hold direction, Sun crossfade. npm test (732), size,
  smoke, smoke:mobile, text mode pass. Code graph rebuilt (3,149 nodes). Remaining: Phases 6–7, the deferred items
  (physical-sky-lut, ozone-twilight-limb, sky-soundscape, max-deep-stars, Auto Bortle data, max texture release).
- 2026-11-05: Phase 6 batch 1 merged (0d6f438 history+deep, 612b08e events): general extra-object selection model (star:/dso:/
  comet:/craft:/guest:), 11 items. npm test (814), size, smoke, smoke:mobile, text mode pass. Layer-code clash resolved:
  precession 'r', meteors 'w' (default ly=bgoscCnmkazhldxw). Budgets low 4.8 / medium 5.59 MB (medium measured 5.44 —
  ~0.5 MB left under its 6 MB line). Batch 2 (live-satellites, stand-on-mars) next, then the Phase 6 review and a PR.
- 2026-11-05: Phase 6 batch 2 merged (5dac108 satellites, 865c9af Mars). Selection-kind clash resolved: Earth satellites 'sat:',
  Mars's moons 'moon:'; satellites are host 'earth' (hidden from Mars). npm test (839), size, smoke, smoke:mobile, text mode
  pass. Budgets low 5.0 / medium 5.79 MB (measured 4.86 / 5.62 — medium has ~0.38 MB under its 6 MB line). Note: pages.yml
  now also deploys on a daily schedule to refresh satellite elements.
- 2026-11-06: Phase 6 review (3 lens reviewers + 1 fixer): 24 findings (11 blocking), 23 fixed in f3cd59f..de8b00c
  (Earth satellites leaking into the Mars sky, Earth-only facts on Mars, Moments links dropping layers/view, meteor bursts
  after a time step, polar-summer shower text, Sun-path azimuths, star-card light-time, text-mode star links, Julian date
  entry, docs figures). Verified correct: Halley 1066 vs JPL Horizons (0.02°), occultations/transits/ring crossings/meteor
  peaks, Mars24 clock, Phobos/Deimos transits. Open: proper motion for the max-only deep stars (needs the Hipparcos cache
  rebuild). npm test (848), size, vendor/textures/data --check, smoke (desktop, sub-path, mobile, UTC + reduced motion),
  text mode pass. PHASE 6 DONE. Next session: Phase 7 (interface & engineering), then the deferred items; the graphify
  graph is rebuilt once at the very end (owner's call).
- 2026-11-05: Phase 7 built in two lanes (engineering merged at 39ac72c, UI at 8ec82b0), with the
  first-use geometry flake fixed at its source (4fa1c92) and budgets re-baselined (40131ce: low 5.2, medium 5.975 MB, both under
  the 6 MB line). Revised per the verifiers: no ribbon fling/haptics, no KTX2 transcoder (bitmap release instead), checkShaderErrors
  kept (measured no gain on SwiftShader).
- 2026-11-05: Owner request: the interface had become dense. Whole-UI redesign from two audits, three competing designs and a
  judge (docs/roadmap/UI-REDESIGN.md), built in four chunks plus QA fixes and folding Display (b048021..e531e1e): one labelled
  toolbar, tabs Up now / Details / Events / Explore / Display (Layers, Settings and About merged; old tab= links alias), a Time
  popover, mode chips with an ordered Esc, a phone tab bar and 44 px targets. Display went from 2.2 screens to 1.
- 2026-11-05: i18n with Vietnamese (b037c4b..4f3c14c): English-keyed js/core/i18n.js, data/i18n/vi.json (1,836 strings, fetched
  only when active), #lang=, Intl dates and numbers, the table posted to the astro worker, the inline loader in Vietnamese, and a
  native-quality terminology and layout review.
- 2026-11-05: Phase 7 final review (3 lens reviewers, an adversarial verifier, 1 fixer): 18 confirmed (2 major: vi.json missing
  offline after an update; a restore re-uploading max's maps after a step-down), 5 refuted (incl. the feared daily SW toast:
  tle.json is outside the version hash); all fixed in 0668010..c03573e, plus Vietnamese names for Vietnam's cities. npm test
  (1043), size (low 5.16 / medium 5.92 MB), vendor/textures/data/modgraph --check, every ci.yml smoke step (desktop sub-path,
  mobile, UTC + reduced motion, staged offline reload, context loss, perf gates low/high), Vietnamese and text-mode smokes pass.
  PHASE 7 DONE. Open: render the goldens once (Actions → CI → Render goldens) and commit them; re-measure the boot and tier
  switch on a real GPU; city names beyond Vietnam's largest stay English data; a native read of the long-form Vietnamese
  (event sentences, tour captions); the deferred items; rebuild the graphify graph (owner's call: once, now).
- 2026-12-26: v2.2 "living surroundings", on branch `v2.2-living-landscape` (uncommitted when this was written). Owner's
  request: the sky view's ground was "pretty much empty", but nothing may be invented ("i don't want you to makeup random
  landscape"); the look should be moody, dreamy, "lonely, liminal"; start at ground level, Space rises, Shift sinks. Built: the
  real place from OpenStreetMap (OpenFreeMap), Mapterhorn elevation and Sentinel-2 2016 (EOX, CC BY) as 3D meshes with sun and moon
  shadows, mirror water, low mist, lamplit streets and a few lit windows (the last two are decoration). Rejected after checking:
  Google Street View / 3D Tiles (billed key, public in a static site), Gaussian splats (the viewer only turns and rises, so they add
  nothing over geometry), Mapillary (token), street photos from Panoramax (360° photos near 1 of 8 places tried). The invented
  hills, trees and roofs of `procedural-landscape` are gone. An audit (3 lenses) led to: Sun-safe 'Find it', plain-word
  visibility, the opening look, a solar filter for the telescope, the city-sky switch, "is this your place?", a bluer day, a proper
  full Moon, the Mars-link fix, a 0.02° telescope, 4096 maps re-made from the 8192 originals (−246 KB), a calmer LIVE dot (idle CPU),
  the stylesheet out of the loader's way, and a cheaper service-worker install. Working copies are LF on every platform now
  (.gitattributes): Windows checkouts failed two tests and the size budgets. Open: audit ideas not done (compile only the first
  view behind the loader; park the frame loop when idle); landmarks are plain extrusions (the Eiffel Tower is a solid outline).
- 2026-12-26, later: the look and the weather (same branch, uncommitted when this was written). Owner's requests: "beautiful, moody",
  Makoto Shinkai's light "but realistic", liminal, nostalgic, lonely; dry roads; occlusion that is soft and barely there (the first two
  tries read as "an artificial black line"); reflections in screen space; the real weather; far land never brighter than the sky behind it;
  "for any online data we use, have a fail condition … and an alert on screen". Built: colours keyed to the Sun's altitude (`HOURS`), a
  sky light probe that the haze, mist, windows and water read, `AirPass`, clouds, rain, snow, fog, wet streets and lying snow from
  Open-Meteo (amounts are data, cloud shapes are not), lamp posts, backups for the map and the elevation, and one notice per
  failing source with Retry. Clouds take the Sun's light off the land and hide the flare, the figures and star names. Budgets
  re-baselined with dated notes: low 5.55 MB, medium 5.99 MB (≈ 1 % left under the 6 MB line), 72 shader programs on medium and high.
  Not done: lightning, halos, drops hidden by walls nearer than they are.
- 2026-12-27: another world (same branch, uncommitted when this was written). Owner's request: "it still lack that oomph feeling …
  global illumination with indirect lighting, some environmental props too … when i open it, i want to feel like i'm in another world".
  Plants, façades and street furniture are allowed now as decoration that fits the place. Built in two rounds: a shadow atlas, light
  probes with many bounces (since then with the walls' own colours and the shops' light), marched clouds that shade the land, towns by
  region, plants by climate and season, wind, a film curve, the depth-first pass and staged loading (a new place: about 2.4 s to the
  neighbourhood, 4.7 s to the whole on an RTX 4070, no frame over 60 ms); the opening shot, tips without a veil, an interface that
  steps back, the light of the day, chase the sunset, twelve beautiful places, weather to taste, sound. One review: 16 findings, all fixed.
  Last pass: the fall through cloud, mist until the place is there, woods dark under snow, spring crowns that thin leaf by leaf, true
  shores and kerbs, nothing tall within 8 m of the viewer and no lamps in lakes, hedges with ends, no curtains in the mist under a broken sky,
  bloom without float buffers. Budgets: program counts per view (dated note). Open: never tried on a real phone, Safari or Firefox;
  the sound was checked by measurement, not by ear; the Vietnamese of the new strings wants a native read; goldens; the graph (on hold).
  Then the owner on the Sun in sky view: the overlay "make[s] the actual sun look like it has a dark spot". The lens flare is gone from the
  ground (from space and at the diamond ring it stays), bright light past white gives up its hue, and no reflection outshines the Sun.
- 2026-12-27, later: the map's gaps (after b817a86). Owner: "can we make it even more accurate, more structures, more fidelity, and also
  improving performance further?" Measured first: within 800 m of the first visit's place in Ho Chi Minh City the map had 422 of some
  6 300 buildings. Added: found buildings (VIDA's merge on Source Cooperative), heights seen by satellite (Google, 2.5D Temporal), the
  map's own shops, bus stops, bins, racks … and narrow canals. Not used, and why: Overture's tiles ("Don't use these tiles in
  production"), the public Overpass servers (all four tried failed or timed out), GlobalBuildingAtlas heights (non-commercial). Faster:
  tile decoding ×3–5, building a site about a quarter, no cache lock on range requests, only what the street sees is drawn. An old
  benchmark had counted two frames as one: the integrated GPU takes about 17 ms at 1280×720 on medium, not 34. Open: aerial photos
  for roof colours and single trees (open services exist for Japan, France, Switzerland, the Netherlands and the USA). One review: 17
  findings, all fixed. The weightiest: which found houses are taken depended on how much of the place was being built, so some ten a
  place came or went after the first glimpse (now decided per tile: none); the heights' index missed cities filed under another cell
  or UTM zone (some 330 files, now 720 cities of the 944 that lie where the dataset may reach; the rest it does not cover).
- 2026-12-27, later still: a look for every weather, and a new name. Owner: "i want more art direction, so it's unmistakably ours", then for
  each weather what it should be: fog dark and scary, rain that refracts light, winter an arctic desolation in blue ice, overcast with an
  Unreal demo's realism, a low Sun "the most beautiful thing in the world", noon with the strong indirect light of The Garden of Words.
  Built by five artists, merged by hand: `moods.js` weighs the weathers and grades the picture; drops bend what stands behind them; banks of
  fog drift with the lamps in them; carved snow, rime, ice and haloes; light thrown up by sunlit ground; far cloud towers; the first look
  goes down a street. The sky and the mist come out of small cubes, which pays for it on an integrated GPU (medium as before, high +7 %).
  One review (logic, graphics, a critic who only looked at pictures): 24 findings, all settled. The weightiest: wet streets white wherever
  a mirrored ray met nothing (light without the exposure), a chase after the sunset that looked away from the Sun, rain out of a blue
  sky, snow drifts cut off in the air, a hatched pattern on far hills, a measured visibility of 0 m drawn as clear air.
- 2026-12-27: the app is called Hereabove 3D (before: Planet Location Marker); repository and Pages address `hereabove-3d`. The UIDs of
  calendar events keep the old name, so that calendars recognise what they have. New README (short, every picture a link to its place and
  moment), docs/GUIDE.md and docs/DEVELOPMENT.md from the old one, a new share card. Open: real phones, Safari and Firefox untried;
  aerial photos for roofs and trees; the knowledge graph on hold.
- 2026-12-27, evening: rain that wets. Owner: "it's light raining, but no wet road … the droplet so slow and so thick, there should be lots of it
  surrounding the light, very slim and very fast", and then: "a light rain won't flood the street, it will wet the street". The drops had been
  averaged over five frames by the supersampling mean. Now they are drawn after it, a hair wide, at their real speed, most of them where a lamp
  shows them; the picture beneath stays while the rain alone goes on (`render/rainfall.js`). How wet a street is comes from the hours before
  (`wet`: a film that darkens, `pool`: water that stands, only in real rain). Hedges and street furniture rebuilt after a look at every one.
- 2026-12-27, night: "review every other physical earth phenomenon, do they appear correctly as one would expect". 85 phenomena looked at by three
  people with a physics book in their hands (`wrong` 39, `right` 29, `missing` 17), then repaired: the light of a solar eclipse falls with the
  light that is left, the eclipsed Moon is copper, sunsets, first light on peaks rose then gold, one horizon from a mountain, the sea's slope by
  the wind (Cox and Munk) and its whitecaps, frost, snow line and lake ice from the days before, dry seasons, meteors, a night sky measured on
  the night map. Kept on purpose, against nature: dark fog, blue deep winter, the glare of noon.
- 2026-12-27, night, later: five things nature has and the app did not. Owner: "yes, build all five". Thunderstorms (flashes in the cloud, bolts,
  thunder that takes its time; never more than three flashes a second, none with reduced motion), rainbows where sunlit rain is, the aurora from
  the ground (the globe's own curtains, seen from below), swell and surf on open shores, snow and sea ice on the globe by season (mean year,
  `data/seasons.png`). Building a place is 10 to 25 % faster with the same bytes.
- 2026-12-27, last: the review before the push. Owner: "make sure to review thoroughly for any bug and avenue for performance gain and implement
  them". Three reviewers (logic, graphics, a critic) proved 33 faults; three repaired them, a skeptic each took the repairs apart and found 14 more,
  which are repaired too. The weightiest: the first glimpse of a place stood on other ground than the whole of it, metres off on hills (a tile not
  yet there is no longer part of the mean); a cold week froze the open Atlantic (the winter is now counted from its real days, one request more a
  winter); quays, houses and jetties sank in Venice and calm lakes lost their mirrors (only shores where waves worth the name come are touched);
  the old view came back when one turned during a flash; a still picture never came to rest under an aurora nobody could see. Whitecaps were hard
  white lenses, now torn crests. New README: every scene taken again from its own link, a rainy evening added.
  Open: phones, Safari and Firefox; thunder and surf by ear; a quay on an open shore is a steep slope, not a wall; the knowledge graph on hold.
- 2026-12-28: walking, and a faster app. Owner: "i want to at least has googlemap-style navigation, you can click on the ground to teleport to that
  coordinate from 1-100m away … under us will be a faint circle … something similar to google map where it morphs toward the new scene with motion
  effect", and: "when you click teleport, it should have a 1-2s "charge"". Built in three parts: a world that stays put (everything made up hangs on
  the map, not on the viewer: `geo/anchor.js`), what one sees (rings of light in the final pass, the glide through the old place, the change under a
  dissolve: `render/steps.js`), and the rules (`app/step.js`). A place 50 m on is built from the tiles that are here in 1.5 to 4 s, so on a busy
  machine the change comes a moment after one has landed. Kept on purpose: browser Back leads to where the walk began, not step by step; no
  footsteps. Speed, on the integrated GPU at medium: streets 18 to 38 % less time a frame, dark skies half, the globe less than half (a constant
  table that every pixel rebuilt; programs without what the weather does not have, `render/lean.js`; no resolves and copies for nobody). Opening the
  page takes 0.6 MB less, a place link is ready in 3.3 s instead of 4.7. A first visit still waits for the street's programs before the film.
  Walked by two testers before the push, one for the feel, one to break it: 23 findings, repaired. The weightiest: houses behind the first row lost their
  walls while one arrived; one landed with one's face against a shop window; the grass changed after one had come to rest (the places now change over
  on the way); a place asked for again after a failure pulled the street away from under the next step. Open: narrow lanes, where every spot is near a
  wall; piers the map draws as houses; a real phone; the sound of a step by ear.
- 2026-12-28, evening: more variety. Owner: "since these are facade, not depending on api but on processing, can we add more variety and diversity?
  more complex biome/city/inhabitation generation, raised pedestrian street, raised land against water surface, different material". Three teams, one
  each for the ground, the houses and the land. Pavements stand a kerb above the street and quays, walls and banks above still water (`geo/sunk.js`:
  what is lower is drawn lower, nothing that stands on the ground moved). Every house belongs to a quarter (ten kinds) as one of some fifty peoples
  builds it: eleven new walls, long blocks taken apart into houses, wear, washing, dishes, awnings (`quarters.js`, `life.js`). Fields have plots, crops
  and a calendar; shores have reeds, boats and jetties; cemeteries, pitches and pastures have what belongs there (`land.js`, `sown.js`, `things.js`).
  Cost: about 1 ms a frame on the integrated GPU at medium, building a place up to a quarter slower among fields, 192 KB more for the sky view.
  Open: harbours and markets as quarters of their own; scaffolds; heath, maquis, mangroves; boats lie still; sea coasts keep their old shape; kerbs
  reach 60 m, lowered water 200 m; not on the low tier.
- 2026-12-28, night: faster again. Owner: "try to gain some performance back, do we have something like LOD? what's the usual optimization for field and grass".
  Measured draw by draw with the card's own clock (`EXT_disjoint_timer_query_webgl2`; a freshly linked program must run some two seconds before it is timed): neither
  grass nor the new walls were what had become dear, but the ground, 147,000 triangles in view on the flattest plain. It has a coarser mesh for the street now
  (`geo/ground-lod.js`), and up to medium a tuft's four corners look up its shadow, not every pixel (high and max keep the sharp flecks of light under trees). Integrated GPU, medium,
  ms of GPU time a frame, before variety / with it / now: a field at Niigata 11.9 / 12.4 / 9.7, a dale's meadow 13.6 / 13.1 / 10.7. A place still takes about half a second longer to
  build than before variety. Looked at and left: skins left out of the lean programs (nothing gained), simpler light on grass (0.2 ms, and one sees it).
- 2026-12-28, late: a calmer corner. Owner: "this whole region looks very cluster … all the time in day selection is just a more direct way of simply sliding the
  timeline below", and of the box over the picture that repeated the weather: "why is this a thing?". The hours stand on the time bar now, each over the time it comes
  at that place (`ui/day-lights.js`); the height is an upright pad, narrow enough to keep its place beside the toolbar in any window; the weather is a button with its
  picture, as large and round as the play button, in the time bar beside the date (hour and weather make the look of the scene), and the only one to say when it is imagined;
  the map's credit is small print in the corner. Chase the sunset stays in Explore.
- 2026-12-28, night, last: the sound of an empty world. Owner: "I want a sense of eeriness. which was the original intention, liminal space … no bird or anything living, just
  wind, leaf. you know that minecraft cave sound? … background music that sound nostalgic, sometimes weird, sometime yearning … the world is empty and you can only ponder what if it
  wasn't the case." No lore. Birds, insects and cars are gone from the sound, the flock and the fireflies from the picture. A calm is nearly silent; gusts, leaves, a lamp's hum;
  eleven things heard from far off, minutes apart, the wind holding its breath before them (`audio/afar.js`); music in short pieces of five moods with long silences
  (`audio/music.js`). The owner heard a constant shaking in the first version: the leaves had been made to flutter at an even 5 and 8 times a second, and the wind was five
  seconds of noise over and over. Leaves are heard only when a gust goes through them now, and no layer of noise repeats. The note that explained the sound on first hearing, which lay over whatever one had just opened, is gone. Measured offline (loudness, peaks, spectrograms);
  how it feels is for ears to say.
- 2026-12-28: three people used the app for a quarter of an hour each (a homesick student, a photographer with a telescope, a teacher with a phone). What they reached for and did not
  find, not yet decided on:
  - *Many wished it:* landmarks that look like themselves (the Eiffel Tower is dressed as an office block) · a link that opens like a letter, with a few words of one's own and the picture
    alone · keeping one's own moments, not only places · which hours and days it rained (on the time bar; a month to choose from) · the verdict "Excellent tonight" knowing the
    forecast, and the next clear night · "step out to where you can see it" when houses hide the Sun or the Moon · hold the hour and slide through the year · the same moment in
    a second place · when does the Moon stand behind this tower · any moment into the calendar · a street without its name, to guess where one is.
  - *In the way, and put right the same night:* sharing lost the imagined weather and offered two links (owner: "we should only have one share button that contain all the info"): one link has
    everything now, and its words name the place and the hour · Enter in the search took an offline guess before the right town online (Freiburg → Orenburg): it waits for the answer, and a
    resting mouse chooses nothing · under the midnight sun the time bar showed Night and Dawn · golden and blue hour say from when to when · + sped up a paused clock and nothing moved · the
    caption of another day lacked its date · the interface stayed after a click and a key · the telescope under cloud did not say why it is empty · beyond the forecast the weather button said
    only "Weather", with a Sun at midnight · after a chase the chip gave the Sun's height of the hour one had left · the year tour spoke of the equinox while the date ran to June, and looked at
    a house wall from noon to noon · the postcard spoke of Jupiter whatever it showed, and in portrait its credit was cut off.
  - *Left:* names of stars over a lit street at night (layers can hide them) · larger type for a projector · the browser's own date box · the clock of a bare coordinate is a guess by longitude.
- 2026-12-29: buildings that hung in the sky. Owner, in Shinjuku: "i'm seeing floating buildings". The map had the top of the NS Building as a part of its own and the tower itself only as an
  outline marked not to be drawn; sixteen city centres had some 1,600 such parts. What is raised is asked now what holds it (`geo/parts.js`): outlines come back, towers reach the ground, and
  what really hangs (Marina Bay Sands, the Umeda Sky Building, the CCTV Headquarters, Address Sky View, the Berlin television tower) stays and is closed from below. A review on real tiles found where the first rule did harm (Euromast,
  the Space Needle's ring, the London Eye, the arch in Pyongyang), all repaired: shafts that go on through their pods, pillars, wheels, parts that only hold each other, one answer
  from wherever one looks. Costs up to 0.1 s of the building of a place, in the worker, where there are many parts. Open: a part without anything near it and no outline is a guess
  (its walls go down); landmarks are still dressed as offices.
- 2026-12-29: a wind one can see. Owner: "can we make the tree swing harder? the music make the wind sound very strong, and the scene, almost static, doesn't convey that". Below 1.5 m/s nothing had moved at
  all, and half of all hours have less than 2.3. Trees sway from 0.4 m/s on, several times as far, branch against branch; the gusts one hears are the gusts one sees (`core/gusts.js`), they
  come from upwind and run through trees and grass, and before something far off is heard the trees stand still too. The nearest shadows move with the leaves. Open: wires, washing and awnings hang still.
- 2026-12-29: music that does not stumble. Owner: "the music stutter a lot … whenever i move, it start stuttering". It never did in tests here, not with every core busy; but a piece took 43 % of a core, live, five
  strings a note and an echo of five seconds, in a thread that has to deliver every few milliseconds, and moving takes the fast cores. Pieces and far-off sounds are recorded in the silence before them now
  (3 to 5 s of work each) and played back; filters wander in steps, silent voices rest, the buffer is 0.28 s. 4 % of a core is left. "Much less", but still "it basically … make the BRRRRR sound for a
  split second a few times when i move too fast": the picture. The test browser had been held to 60 pictures a second, the owner's screen shows 165; let run free, the card was full and the machine
  froze for up to 0.7 s, again and again. The loop keeps a pace now and never lets pictures queue: 19 ms at most in the same turn.
- 2026-12-29, evening: three more people for a quarter of an hour each (one awake at night, a mother in Cần Thơ with a phone, a travel writer), on the owner's word "do another user simulation again".
  - *What broke their trust, put right:* a reload gave another street than the search had (coordinates kept finer than the link's) · Lào Cai went by China's clocks, being nearer to a Chinese town (a place goes by the
    nearest city of its own country now, up to 1000 km) · a place opened from a link was not among the recent ones · an evening set running stood still after a reload · a bright sky under cirrus was called overcast ("thin high
    cloud" now: the picture had been right) · gold promised under a closed sky · red creeper at Christmas and on desert walls (it sheds its leaves, and climbs only where it rains in summer) · traffic lights in Geiranger.
    A review on real places found where the first repairs did harm: Réunion and Guam on their mother country's clocks, wards of Surabaya called villages without a light, lights that came and went as one
    walked, a shared day at 1 h/s running off. The size of a place is judged once for a walk now, and by its streets too: villages have 3 to 12 km of them within 500 m, such wards 13 to 18.
  - *Found on the way:* the map tiles say what a place is (city, town, village, hamlet), which nothing read. It decides on the signals now, and on heights and shops (next entry).
  - *Wished, not yet decided on:* rivers in their own colour; landmarks in plain masonry · keeping one's own moments, a few words of one's own in the link, the ambient mode staying in the street ·
    "where is it raining now?" · the map of the neighbourhood from a street · the lunar date in Vietnamese · holding a key to walk on · larger letters · the street's name · "take me to the water, to a square".
  - *Left:* hiding the interface leaves the labels, resting does not · imagined weather travels along to the next place · the postcard's compass letter and "Weather: imagined" stay English · clouds smeared at night ·
    the first click after arriving did nothing once · on a phone the panel stays open on arrival · the search does not know where one is · the sea lost in haze from 40 m.
- 2026-12-29, night: villages that stay villages. Owner: "so, how do we detect what type of building we should draw, city, village, etc? do we have accurate reference/api or just assuming?", and, of the villages five
  storeys high, "fix the village first". No free service knows the height or the kind of every house. What was guessed from tightness alone is learned now (`geo/heights.js`): from the heights people have mapped
  in some 1,700 tiles all over the world and Google's satellite heights of Africa, Asia and Latin America, 139,000 houses in 475 places. The usual house has two storeys in villages and towns alike, three where they
  stand tight; in cities two to four; half as many in West Africa, half as many again in Korea. What helps most is a place's own measured houses: they set the scale for the rest. On places not learned from, off by 1.0
  storeys (1.2 before), by 0.6 where one house in twenty is measured; two storeys or more too high in 1 place of 100 (5 before). Shops counted, too: one house in twenty in villages, one in twelve in towns, more
  than one in four in tight city streets; made up accordingly. In villages and towns what is tall or large is a house, not flats or offices. Seen: Oia, Merzouga, Ronda, Eguisheim, Rothenburg, Zermatt, Hallstatt,
  Djenné, Galena; Paris, Siena, Seville, Yanaka, Hoi An, Galata. A review on real tiles found where the first version did harm, all repaired: houses that grew when the far tiles came, between tiers and after a
  reload (the size of a place and its scale go from the first glimpse to the whole, and into the address); Istanbul's districts and Soviet towns of slabs taken for less than they are; American main streets, barns,
  town halls and suburbs turned into cottages or old towns; Korea built like northern China. Open: no desert was measured by anybody, so Merzouga's level is that of the towns nearest to it; the ground plan of a hotel round its court counts as one large house.
- 2026-12-30: surfaces that cut through each other. Owner, in the Forbidden City: "some surface overlap i notice". A hall there has walls of 5 m and a roof of its own on them; 5 m is also what the tiles say of what nobody has
  measured, so the walls were guessed at three storeys and swallowed their roof, a dark band through the façade. A count of walls lying in one plane showed it was no single case: 95,000 m² within 420 m in New York, 7,400 in
  the Forbidden City, from houses the map draws twice, and towers inside their halls (`geo/parts.js` `untangle`): 1,600 and 39 now. Colours written by name (indianred, firebrick) are read, terraces of a metre are a metre high,
  and what is drawn in parts has no made-up shops. Open: the roofs of such halls are flat boxes, for the tiles leave out their shape.
- 2026-12-30: famous buildings as they are. Owner: "do we have a way to insert actual famous structures? it's all prodecurally generated now". The vector tiles leave out what OpenStreetMap knows of roofs, and the Forbidden
  City came out as blocks with shops. Twenty-two landmarks have files of their own now (`data/landmarks/`, `scripts/build-landmarks.mjs`, `geo/landmarks.js`), fetched near their places: the Forbidden City (2,213 parts, with
  curved roofs, terraces and, up close, pillars and lattice doors, which are ours), Westminster and the Empire State Building from OpenStreetMap; the Eiffel Tower as lattice; the others, from Notre-Dame to the Taj Mahal, after
  models free of rights, shapes only. They have the town's materials and light. Seen from square and street; not checked against photographs one by one. Left out: Sensō-ji, Huế, Angkor and the Statue of Liberty (no free shapes
  good enough), Himeji (free, to come), the Mont-Saint-Michel and the Golden Gate Bridge (they need the ground and the water under them).
- 2026-12-30: the air before a tower. Owner, of a picture taken two seconds after arriving: "this is bad, the building is more scattered than the sky". What stands high was faded toward the pale horizon, and on arrival came out of
  white mist, both brighter than the blue behind it. It fades toward the sky it stands against now, and comes out of it.
- 2026-12-30: soft light and walls with depth. Owner: "can we increase the graphic fidelity further? a more complex world and structure", "the indirect lighting should apply to all weather", "try to get it to AAA level for max
  setting, everything lower get lesser/off version of it", and of the cost: 15 ms a frame on Max as a guard, no fence. What stands near takes the soft light away and on Max gives its own back, in every weather, by night and in fog
  (`render/ambient.js`, High and Max). Windows lie back in their walls and have a room behind them, large panes mirror the houses opposite, and sills, cornices, courses, shop fronts and corner stones are built, to 24 m on High and
  85 m on Max (`geo/trim.js`, `WALLS`). Measured on Max at 2560 × 1600: 6.5 ms a frame in the Forbidden City, 8.7 in New York, 9.8 in Paris, 10.3 in Tokyo on a rainy night; Medium and Low draw what they drew. Three reviewers
  found sixteen faults in the landmarks, the light and the walls, all repaired, among them two older than this work: a flash of lightning before the place was there took the effects of the picture for the rest of the visit, and
  after a lost graphics context a grey day stayed blue. Signs, which carried blank pale
  squares, have names nobody can read, in letters, characters, or lines with strokes, as the region writes (`SCRIPT_CHUNK`, every tier); the test for them showed that northern India, Bangladesh and Nepal
  had been furnished like China, and Hong Kong like Southeast Asia (`WHERE` in `geo/town.js`), which is put right. Open: no lamps hang in the rooms by night; reflections in large panes are softly bent; Big Ben always says eight minutes past ten.
- 2026-12-31: closer to the drawn films, and to a game. Owner: "some of them still looks very generic, they have neither the AAA feel or the Makoto Shinkai feel", then, of the pictures: "it mainly just look bad and flat in mid day", "there's lots of
  color, the blue shadow has a tint of pink at the edge for example", the bloom "a bit too much", the pink "down a bit", cars "a bit less common to save resource. This's an empty world after all". Pictures were measured against frames of the
  films (how far light and dark lie apart, edges, empty areas, blue in the shade). On High and Max now: photographed surfaces and rooms (24 scans, 24 rooms, all CC0), an eye that opens in the shade, a longer lens (56° for 70°), noon with the evening's
  structure and colours of its own in the shade, a glow like film's; parked vehicles made in code, fewer than half of what real streets have, and small things at the walls' feet; trees, hedges and grass leaf by leaf, with flecks
  of sunlight below. Then a look at what it all costs ("can we do a performance overview"): 16.8 ms a frame in the leafiest place, 13.4 after it, with the same picture; and on the way leaves that were streaks whenever one stood still, a second square of shadows
  that never swayed on Max, railings that threw no shadow (seen by the owner) and a rose edge that spilled over all the ground under a cloud (the same). Open: main streets are still bare at the foot of their walls; covers of cars have
  no folds; in deep woods the old painted trees begin behind the real ones; the pictures of the surfaces take some 400 MB of the card's memory on Max, 100 on High.
- 2026-12-31, night: that work reviewed by three (light and surfaces; vehicles and streets on the real tiles of 36 places; trees through the year). Twenty-three faults, all repaired. What a visitor would have seen: a clear noon burnt pale paving white
  (the Sun a little weaker, the eye may close further, sunny paving glows no more); Medium and Low had lost their own light, for no eye makes up there for a deeper shade (`EVEN`, and behind `RIM_TAPS` in the shaders: they have it back, compared picture by
  picture); photographs that did not fit (flaking plaster like camouflage, rust in violet); the town's noise in hard squares on snow, dust and dirty panes; pink shade under trees and on snow; every trunk and branch wound inside out, which was
  older than all this; twigs that hung in the air; bamboo without leaves; near trees black before green ones on grey days; handlebars and mirrors that touched nothing; scooters through garden walls, gone after a step; cars for the wrong side of the
  road in Thailand, Indonesia, Kenya and more (the side goes by country now, `LEFT` in `geo/town.js`); a third of a street's triangles inside the houses next door. And what nobody would have understood: one of 72 pictures missing, or a lost
  graphics context, took all photographed surfaces away for the rest of the visit. Open: the rooms behind the panes were photographed by day, and here and there one sees daylight through a window of theirs at night; a crown changes its shape when it turns from painted to real; petals under a cherry are few; a car now and then narrows a lane of 2.8 m.
- 2026-12-30, evening: the world as the data has it. Owner: "i want to improve world accuracy by extracting as much available infomation from any free open data", then "fix from ourside. use everything available from the data". Three researchers
  measured what we have and do not use, and which open sources are better, at a dozen places each; a fourth tried to refute them and tested USA Structures besides. What was ours to repair: our own smoothing of the ground was the largest error (mean error of heights in hill towns 2 to 12 m,
  0.2 to 0.6 with the surveyed tiles near by, 1 to 2.5 without them); towers whose parts have no height were drawn 5 m high (Vietcombank Tower is 186); and trams, elevated railways, piers, ropeways, runways, what streets are paved with, playgrounds, courts,
  underground entrances and summits lay unread in tiles already loaded. All that is drawn now. Trees go by how dark the woods of the place itself are (Gimmelwald: 93 % of the trees by a real one, 73 before). The owner looked at the pictures as they came: banks like
  saw teeth, a bridge "very thick in that black material", "floating just above water", "broken geometry", a mirror that "makes no sense". So streets by a river have quays now, bridges have arches or piers with the river below them, and water no longer mirrors the upper side of
  what lies over it. Three reviewers then walked through a dozen cities: water that leaned, houses sunk into slopes, lamps through viaducts, bridges
  that changed with a step; and the owner saw it first where a river "just raise up to the bridge": it climbed 8 m over the last 50 m of what is finely built. Rivers are level now to 400 m, with walls and arches; high bridges and elevated roads have decks, piers and cables of their own. Then the cost, for the owner asked for that, too: the ground shaped in
  long pieces, heights read from the finished grid, half the ground's triangles gone again, and its early depth hides things once more. At the heaviest spot by the Seine a frame costs what it did before all this (2560×1600, best quarter of the frames: Max 12.3 ms, 12.4 before; High 8.0 and 8.0; Medium 4.3 and 4.3); the first glimpse of a place takes a quarter longer to build. Two more reviewers at places nobody had looked at: no ground at all far out on a
  large lake, pools as deep as the river beside them, paving that sagged over the water, a glimpse that jumped on hills. And the owner, of a link of his own: "the sun is a lot stronger, it looks different from what you took": the clouds hung on the way one had come to a moment; now a
  sky belongs to its place and its hour, and a link shows what was seen. Then the owner asked for pictures of all that had come from the map, and they showed what
  no test had: trams that turned in corners, cable cars through the houses of La Paz, a trough of flowers on a basketball court, and "is the railway supposed to be made of wood? i thought it's metal": the elevated railway had a floor of planks. It has ties now with air between, on its girders. Far viaducts and elevated
  roads cost less than half. Open: rivers where only satellites have measured them; elevated stations; bare strips between an airfield's aprons, which the satellite does show as bare. Measured and not yet taken, for they are new sources: heights of houses from swisstopo (less 3.5 m), BD TOPO (`hauteur`)
  and USA Structures, 0.5 to 1.6 m off where we are 2 to 5. For Vietnam's houses nobody has anything better that is open.
- 2027-01-02: events that show where to look, and the Earth from every other world. Owner: "sometimes when clicking an event it change the sky but i don't see where i'm supposed to look at, in outer space the jump to it button straight up does nothing. some event
  simply doesn't show up at the specific location i'm standing in", of the two entries for Moon and Mars "do we merge them or keep separate? you decide", and "it'll be really cool if we can view earth from other planet on the ground with accurate atmosphere too". Of 58 jumps from the
  globe and the solar system 45 had shown nothing. Now every event knows when and how it is seen from here (`astro/event-sight.js`), a jump ends on a picture of it, from the ground or from space, and a chip says where to look, offers the other picture, a city that sees it and a clear
  sky (`app/event-jump.js`, `ui/event-chip.js`). One list, "See the Earth from…", for the Sun's side, the Moon and all planets: over the planet's edge (`astro/host-worlds.js`, `render/near-world.js`), then down to the ground or the cloud tops (`render/world-*.js`, `astro/world-air.js`,
  `geo/world-land.js`). Then the owner, of Mars: "there's no reason visiting a planet like mars should take that long since it's just mostly empty ground and sky". It was one program, which Direct3D's compiler unrolled for 4 s: 4.2 s became 0.6, and a tenth from beside the planet. The same look at
  compilers made a street on a first visit ready 1.3 s sooner, and leaving the comments out of what is published makes the first download a fifth smaller. Of Jupiter: "cloud kinda look transparent, is that a correct thing?" It was not: they were a mist of 2/km, and are solid now. Of the film: "when we
  forwabd and backward time, i saw some cloud got flatten into thin streak": the clouds of the sky view were carried 48 km beside their map while the clock was drawn by hand. Three reviewers found 31 faults more, all repaired, among them star trails that no longer started (a constant had moved away from
  two of its uses: `test/repo.names.test.mjs` looks for such names now). Open: Phobos and Deimos are not drawn from beside Mars; clouds go soft in the telescope; Uranus is calm to the point of low contrast; the giants' hazes are educated guesses; no real phone was tried.
- 2027-01-02, morning: one way to every world. Owner: "for the moon we have a transition scene, but we can't turn camera on the moon. for other planet we jump immediately to them, but we can turn camera normally. i want at least a transition animation, and ability to turn camera", and
  "we unite the emchanism so make sure there's no waste code or performance drag". The Moon's view had a flight and a fixed camera, the planets a free one and a cut. Now there is one flight and one look: over the Moon and on the Sun's side one turns and zooms with the sky view's own control, over
  that place's own horizon, and one flies to the planets, between them, down to every ground, and home. The line flown is the real one: the Sun and the planets draw together round the Earth, the planet comes past from behind, and at the end the Sun goes down behind it. Nobody waits longer
  for it: the place is made ready on the way. A frame costs what it did (6 ms at 165 Hz on the owner's card; a snapshot on the way a quarter of one). Found with it: one's own street was loaded for nothing whenever one came home to the globe, the ground below was made ready in the middle of
  an arrival, and from a page opened beside a planet home lay over the wrong place. The pictures of the places themselves are the same to the pixel. Three reviewers tried to lose their way: 23 faults, all repaired, most of them for who changes his mind on the way (the Globe button gone dead 45 radii out, all names away for
  the rest of the visit, home in another view than one had left), and one of a slow machine, where the way home began on the ground; `test/app.journey.test.mjs` and `test/app.worlds.test.mjs` walk those ways now. Open: the driver draws the very first sky of a visit late (some 0.13 s, at the hand-over, where the picture rests).
- 2027-01-02, afternoon: the clouds of the giants, made anew. Owner, of Jupiter: "i'm still seeing it transparent. also, why do all those cloud on other planet so thick and slushy? is that supposed to be how they look? idk, it loses a lot of those "cloud feeling"". Nothing had shone through them since
  they were made solid; but a solid surface with smoothed slopes and light glowing out of it looks like wax, and wax looks translucent. And no, they would not look like that: nothing that has been measured speaks for a floor of heaps on any of the four (ASTRONOMY §7d says what does). They are volumes now as the Earth's own
  clouds are, heads on heads with soft skins, shut a few hundred metres in, and each planet has a character of its own. They cost less than before: Jupiter on Max in the first second 1.2 s of Direct3D's compiler instead of 3.6 (one program for both maps, and a noise whose loops are not unrolled), the quick map 18 ms of the card
  instead of 45, the fine one 0.49 s in pieces instead of 0.63; with an hour going by each second the frames stay at 6 ms at 165 Hz. Two reviewers found ten faults, all repaired, and the worst were older: whoever *flew* to a giant saw its clouds without their air, in black outlines before a dark horizon (a link showed them rightly);
  with time at ×60 new tiles were drawn into the map that was still fading out (through a sunrise 191 of 982 frames jumped by more than 5 %, up to 98 %; now 10, up to 7 %); and on Low the rings of Saturn and Uranus burned by day. Nights are kept brighter in the map than they are, for what half a float holds.
  What is published of the shaders goes without comments and indentation now, as the modules did before: a quarter less text for the card's compiler, 100 KB less for a street and 30 for a first visit (`scripts/lib/jsscan.mjs slimJs`; every program of a tour through the app was compared, letter for letter). Open: every shape finer than half a kilometre is a guess, and so is how dense a sheet one would meet.
