# The astronomy behind Hereabove 3D

Every position in the app is computed in the browser by
[Astronomy Engine](https://github.com/cosinekitty/astronomy) 2.1.19, vendored as
`vendor/astronomy-engine/astronomy.js`. Our code wraps it in a small, tested set of frame
conversions so that the Earth, the observer, the beams and the star sky all agree. This document
explains those conversions, the formulas we add on top, how accurate the result is, and where the
methods come from.

All of this code lives in `js/astro/` and is *pure*: no DOM and no three.js. It runs identically in
the page, in the module worker (`js/astro/worker.js`) and in the Node test suite
(`test/astro.*.test.mjs`).

---

## 1. Time

- **Input.** App time is UTC milliseconds (`Date` epoch, i.e. UT). `AE.MakeTime(new Date(ms))`
  derives Terrestrial Time internally with ΔT from the Espenak–Meeus polynomials. We never pass TT
  ourselves.
- **Sidereal time.** `AE.SiderealTime(time)` returns Greenwich *apparent* sidereal time (GAST, in
  hours). It is measured from the true equinox of date, so it includes the equation of the
  equinoxes.
- **Range.** The clock is clamped to 1000-01-01 … 3000-01-01. A "Reduced accuracy" badge appears
  outside 1800–2200 (see §8).
- **Julian date.** `jdUT = ms / 86 400 000 + 2 440 587.5`, kept in the snapshot for display.
- **Calendars** (`core/tz.js`). Instants are UTC and `t=` is a proleptic Gregorian ISO instant at
  every epoch. Displayed calendar dates before Friday 15 October 1582 are **Julian**, as the records
  of the time give them (4 July 1054, 29 February 1504): `toCalendar` goes Gregorian → Julian Day
  Number → Julian (the standard integer algorithms; JDN 2299160 = 4 Oct 1582 Julian, 2299161 =
  15 Oct 1582 Gregorian, 2451545 = 1 Jan 2000), weekdays are shared (Thursday 4 → Friday 15
  October), the Julian calendar's leap day comes every fourth year (29 Feb 1500 exists), and typed
  dates on or before 4 Oct 1582 are read as Julian (the ten days between never existed). One
  worldwide cut-over is a simplification: Britain and its colonies switched in 1752, Russia in 1918,
  so a British date between 1582 and 1752 in the records is still Julian. The clock's floor,
  1 January 1000 proleptic Gregorian, shows as 27 December 999 (Julian).

---

## 2. Frames

| Frame | Definition | Used for |
|---|---|---|
| **EQJ** | Mean equator and equinox of J2000.0 (≈ ICRS); +z = north celestial pole, +x = vernal equinox | Astronomy Engine's native frame. Everything we draw is expressed in it, through S. |
| **EQD** | True equator and equinox of date | Displayed apparent RA/Dec and alt/az only. |
| **EF** (Earth-fixed) | +x = latitude 0 / longitude 0, +y = 90° E, +z = north pole (polar motion ignored) | The Earth texture, the pin, picking. |
| **Scene** | three.js world: **+Y = J2000 north pole**, 1 unit = Earth equatorial radius (6378.137 km), Earth's centre at the origin | Rendering. |

### The mapping S (EQJ → scene)

```
        ⎡1  0  0⎤
    S = ⎢0  0  1⎥        scene = S · eqj   ⇔   (x, y, z)_eqj → (x, z, −y)_scene
        ⎣0 −1  0⎦        S⁻¹ = Sᵀ          ⇔   eqj = (x_s, −z_s, y_s)
```

S is a proper rotation (−90° about X). It follows that:

- `raDecToScene(α, δ) = (cos δ cos α, sin δ, −cos δ sin α)`;
- `sceneToRaDec(d)`: `α = atan2(−d_z, d_x)` wrapped to [0°, 360°), `δ = asin(d_y)`.

**Matrix layout gotcha.** Astronomy Engine's `RotateVector` computes
`x′ = rot[0][0]·x + rot[1][0]·y + rot[2][0]·z`. A row-major matrix M therefore has
`M[i][j] = rot[j][i]`. `frames.aeRotToM3` does this transpose, and a test checks it against
`RotateVector` on random vectors to 1e-15.

### Earth orientation (every snapshot)

```
time    = AE.MakeTime(new Date(tMs))
GAST    = AE.SiderealTime(time) · 15°
PN      = aeRotToM3(AE.Rotation_EQD_EQJ(time))     // undoes nutation (IAU 2000B) and precession (IAU 2006)
E       = PN · Rz(GAST)                            // EF → EQJ;  Rz(θ) = [c −s 0; s c 0; 0 0 1]
earthMatrix = embed(S · E · Sᵀ)                    // column-major 4×4 for three.js, rotation only
```

three's `SphereGeometry` puts u = 0.5 (longitude 0) at local +X and u = 0.75 (90° E) at local −Z.
That is exactly S·EF, so an equirectangular Earth texture needs no offset:

- `latLonToLocal(φ, λ) = (cos φ cos λ, sin φ, −cos φ sin λ)`;
- `localToLatLon(v)`: `φ = asin(v_y)`, `λ = atan2(−v_z, v_x)`.

With E = Rz(θ) alone, S·Rz(θ)·Sᵀ is three's `rotation.y = θ`, which was v1's convention.

**The sky is static; the Earth moves.** Stars, constellations, the Milky Way and the ecliptic are
placed once at load, in J2000 scene coordinates. Precession and nutation appear because the
Earth's axis (`earthMatrix`) moves inside that fixed sky. Over centuries the celestial pole
visibly drifts away from Polaris. The one exception among the stars is proper motion: the 1,183
stars that move at least 100 mas/yr are moved to the snapshot's epoch (§5d).

The two grids are the exceptions. The alt-az grid follows the observer. The equatorial grid is
drawn **of date**: it is built in J2000 RA/Dec and turned by `S·PN·Sᵀ = earthMatrix · RotY(−GAST)`,
since `S·Rz(θ)·Sᵀ` is three's `rotation.y = θ`. Its pole is therefore `earthMatrix·ŷ`, the pole the
sky turns around, and its 0h line is the true equinox of date. In 1066 that pole is 5.2° from
the J2000 one. The ecliptic stays J2000, because its plane moves only about 47″ per century.

---

## 3. The observer

```
obs       = new AE.Observer(φ, λ, h)                        // geodetic WGS84 latitude, longitude, metres
posLocal  = latLonToLocal(φ, λ);   posS = earthMatrix · posLocal
up        = posLocal
east      = normalize((up_z, 0, −up_x))                     // = (−sin λ, 0, −cos λ)
north     = cross(up, east)                                 // order matters: this points north
{east, north, up}S = earthMatrix · {…}Local
```

The pin is placed at the **geodetic** latitude on a **unit sphere**. Its normal therefore equals
the WGS84 geodetic zenith that Astronomy Engine uses, so our altitudes match its altitudes. The
cost is a displacement of the pin's *position* of at most about 21 km against the true ellipsoid
point (§8).

Altitude and azimuth of a direction `d`: `alt = asin(d·up)`, `az = atan2(d·east, d·north)` wrapped
to [0°, 360°), measured from north through east.

---

## 4. Bodies (`js/astro/snapshot.js`)

The Sun, the Moon and the seven planets, in the fixed `BODIES` order.

### Every frame (`detail: 'frame'`, about 0.15 ms for all nine)

```
eq        = AE.GeoVector(body, time, false) − AE.ObserverVector(time, obs, false)   // = AE.Equator(body, time, obs, false, false), bit for bit
dirS      = S · normalize(eq.vec)        // topocentric, astrometric J2000, light-time corrected → beams, glyphs, labels
v         = S · normalize(geo☉ − AE.ObserverVector(…)) − dirS☉   // the Sun's annual aberration
dirS☾     = normalize(dirS☾ − (v − dirS☾·(dirS☾·v)))       // the Moon made astrometric too (below)
distAU    = eq.dist;  distER = distAU · 23 454.8;  lightTimeS = distAU · 499.004784
angDiam   = 2·asin(R / (distAU · AU))                      // the Sun: 2·sunAngularRadius(distAU)
geo       = AE.GeoVector(body, time, true)          // the Moon: AE.GeoMoon(time)
geoDirS   = S · normalize(geo)                       // geocentric → sub-points, footprint, lighting
sunDirS   = geoDirS of the Sun
{altGeom, azGeom} from dirS against the observer's ENU basis
observer.sunAltDeg = altGeom of the Sun;  twilight class from it
```

- **The Moon's astrometric direction.** Astronomy Engine's Moon is geometric (no light time, no
  aberration), which for the Moon is its apparent place: over the 1.3 s light time the Earth's
  orbital motion and annual aberration cancel to 0.7″. Every other `dirS` is astrometric, so the
  raw Moon sat about 20″ off against the Sun and the stars. The snapshot removes the aberration a
  star in the Moon's direction has, with the Earth's velocity over c taken from the Sun's apparent
  minus astrometric direction (its unknown radial part is ≤ 0.35″). The Sun–Moon and star–Moon
  separations between `dirS` vectors are then the apparent ones: 9.2″ at Luxor's greatest eclipse
  on 2027-08-02, not 19″.

- **Light time.** `Equator` iterates light-time, so the beam points where the body *was* when the
  light now arriving left it. The panel says this in words: "The light you see from Saturn left
  1 h 21 min ago."
- **Parallax.** Directions are topocentric. The Moon's parallax reaches about 1°, so the Moon beam
  from Hanoi and the one from Paris do not point the same way.
- **Cheap extras.** The frame pass also refreshes magnitude and phase (`AE.Illumination`), angular
  size, J2000 RA/Dec, elongation (the Sun–body angle from the geocentric vectors), sub-points and
  the eclipse flags. Its alt/az is the geometric value plus refraction (§6), within about 21″ of
  the full value.

- **While time runs fast** (10× and more, `glide`) every frame is another instant. The geocentric vectors, magnitudes and phases
  are then taken from a cubic through four instants two hours apart, one of which is worked out as the
  next is reached, in place of some hundred VSOP series a frame (370 → 35 µs, and no garbage). Against the
  exact values the Moon is off by at most 0.0004″, every other body by 0.00001″, a magnitude by under
  0.01 (the Moon's, hours from new). The Earth's turning, the observer's place, the parallax and the bodies' own
  rotation stay exact, and so do live and paused views, the panels' full snapshots, videos, and rates so high that a frame leaps 40 minutes.

### Four times a second (`detail: 'full'`, drives the panels)

```
eqd   = AE.Equator(body, time, obs, ofdate=true, aberration=true)    // apparent RA/Dec of date
hor   = AE.Horizon(time, obs, eqd.ra, eqd.dec, 'normal')            // refracted alt/az
constellation = AE.Constellation(raJ2000, decJ2000)
moonPhaseDeg  = AE.MoonPhase(time)
```

- **Sub-points.** `subLat` and `subLon` come from `Eᵀ · geoDirS` through `localToLatLon`. This is
  the same construction the Earth shader uses for the sub-point dots.
- **Elongation side.** "Morning" when the body's ecliptic longitude is west of the Sun's, otherwise
  "evening".
- **Up.** The Sun and Moon count as up while their upper limb clears the horizon: refracted
  altitude plus the semi-diameter, above 0. The beams, the Sky panel and the labels in both views
  use this flag. The sky view draws bodies refracted (§6), so at the almanac's sunset the drawn
  Sun's upper limb touches the horizon while the panel still says "up". In the real
  surroundings, sky-view labels test the same apparent altitude against the skyline instead of 0
  (§6, *Real surroundings*).

### Why the drawing uses astrometric J2000 and the tables use apparent of-date

The star catalogue is astrometric J2000, so beams drawn in the same frame land on the right stars.
The printed alt/az is what an observer would measure. The two differ by two things:

- annual aberration, at most 20.5″;
- atmospheric refraction, about 34′ at the horizon and 0 at the zenith.

Both are stated in the About panel.

### The Moon at true scale

The Moon is drawn as a sphere of radius 0.2724 (1737.4 km) at `moonPosS = S · GeoMoon · AU_ER`,
about 60 Earth radii away. Its orientation is the IAU rotation model:

```
ax = AE.RotationAxis('Moon', time)                        // pole RA α, Dec δ, prime-meridian angle W
R  = Rz(90° + α) · Rx(90° − δ) · Rz(W)                     // body-fixed → EQJ
moonMatrix = embed(S·R·Sᵀ, translation = moonPosS)
```

Libration falls out of this for free. The shader lights the Moon with Lommel–Seeliger reflectance
from the true Sun direction. The phase you see is therefore correct by construction, not drawn from
`MoonPhase`, with faint earthshine on the night side.

### The solar system to scale (`js/astro/orrery.js`, the 'powers of ten' zoom)

Zoomed out past 150 Earth radii the globe view goes on into the solar system (`render/orrery.js`).
Every snapshot, at both details, carries heliocentric positions in AU, scene axes, Sun at the
origin:

```
helio.earthS = S · AE.HelioVector('Earth', t)                 // geometric
helio.posS[i] = helio.earthS + S · GEO_i                       // GEO_i = GeoVector(body, t, true) / GeoMoon
helio.posS[Sun] = 0
```

So the line the orrery draws from the Earth to a body is exactly the body's geocentric direction
(`geoDirS`), and within the beam's topocentric parallax (≤ 25″ for planets, ≤ 1° for the Moon) of
the beam itself. A body is drawn where its light left it (light-time), at most 2 × 10⁻⁴ AU (Jupiter)
off its geometric orbit: far below a pixel.

**One linear scale.** The globe scene maps into the orrery by x_AU = earthS + x_R / AU_ER, and the
orrery camera is the globe camera mapped across the same way. A uniform scale keeps every direction,
so the beams, the orrery's lines and the stars at infinity agree at every zoom: distances are to
scale, only the bodies are enlarged (sprites with a minimum size; the Earth and the Moon at true
size while that is larger). Compressing heliocentric distance (a log scale) was rejected: it bends
the Earth→planet lines away from the planets' true directions, so Mars would no longer be "in Leo"
on the orrery while its beam says it is. Bodies off the screen get an arrow where their line leaves
it, labelled like a beam.

**Orbits.** One sidereal period (`AE.PlanetOrbitalPeriod`) of each planet's `HelioVector`, centred on
the current time, 256 samples, and one sidereal month of `GeoMoon` (128) around the moving Earth,
from the worker (`orbitPolylines`); re-sampled only when sim time moves a century away (perihelion
precession is ~0.3° a century, sub-pixel).

**The camera.** Distance D from a pivot that slides from the Earth (150 R) to the Sun (4 AU) as
w = 2u² − u⁴, u = D / 4 AU (0.1 R off the Earth at 150 R; the Earth stays within about two thirds
of the half-frame); the view direction is fixed in J2000 ecliptic coordinates (not the turning
Earth), lifted to at least 35° above the ecliptic while zooming out through 3000 R–1.5 AU, with the
camera's up turning from celestial to ecliptic north between 1000 R and 0.5 AU. The crossfade from
the globe runs over 80 → 150 R, smooth in log distance.

**The retrograde figure.** For a selected planet the orrery keeps its last 24 sight lines at fixed
sim-time steps of a 110th of the synodic period (Mars 7.1 d, Jupiter 3.6 d, Mercury 1.05 d), each
from the Earth's heliocentric position through the planet's (both `HelioVector` at t_k = ⌊t / step⌋ ·
step − k · step, so the set does not depend on the frame rate), extended to a backdrop 2.5 × the
largest Earth–planet distance of the set. That is the textbook figure: as the Earth overtakes an
outer planet (or an inner one overtakes the Earth) the lines' ends on the backdrop turn back and
fold into a loop. The fold needs the backdrop farther than v⊕ / ω_retro (≈ 2.5 AU for Mars at
opposition), hence the 2.5 ×. The true loop on the sky is the trails layer's path at infinity, which
the extended lines point into.

### Planet discs, Jupiter's moons and the libration (`js/astro/disc.js`, `js/astro/moons.js`)

The globe's planet medallions (`render/planets.js`) and the Details card's eyepiece portrait
(`ui/eyepiece.js`) draw each body as seen from the observer, from snapshot fields filled at both
detail levels (they cost ≈ 0.03 ms together):

```
ax      = AE.RotationAxis(planet, t − lightTime)          // the instant the light left
R       = Rz(90° + α) · Rx(90° − δ) · Rz(W)               // as for the Moon
poleS   = S · R·ẑ;   primeS = S · R·x̂;   spinDeg = W      // the Moon's from its own matrix
lightS  = normalize(dirS☉ · d☉ − dirS · d)                // body → Sun, from the two topocentric vectors
ringTiltDeg = AE.Illumination(Saturn).ring_tilt           // positive while the south face is seen
galilean = AE.JupiterMoons(t − lightTime♃) / R♃ (scene frame) + flags     // below
libration = AE.Libration(t)                               // 'full' only: it feeds the card
```

- **The disc frame.** `discFrame(dirS, up)` builds `ez` toward the observer, `ey` the projection
  of `up` on the sky plane and `ex = ey × ez`. The medallions and the card use the planet's pole as
  up (planet north up; on a north-up sky east is then left). A true-scale view passes a camera's up
  instead. In that frame `discView` gives the sub-observer latitude `asin(pole·ẑ)` (for Saturn the
  ring opening B), the phase angle `acos(light·ẑ)`, the bright limb's direction and the central
  meridian. The phase angle from `lightS` matches `Illumination`'s within 0.04° for the planets
  (the Moon differs by its ≈ 1° parallax: ours is topocentric, AE's geocentric), and Saturn's
  opening matches `−ring_tilt` within 0.02° (2026-11-03: 6.5°, south face).
- **The impostor.** The shader (`shaders/planets.glsl.js`, and its JS port in the card) ray-traces
  an oblate spheroid (Jupiter 0.065, Saturn 0.098, Mars 0.006) along the IAU pole, lit from
  `lightS`: Venus's crescent and Mars's gibbous disc are exact. Saturn's rings are the plane through
  the centre normal to the pole, with Cassini radii (C, B, Cassini division, A, Encke gap) and
  representative optical depths; the slant opacity is `1 − e^(−τ/|μ|)`, the globe shades the rings
  and the rings shade the globe along the same Sun ray. **Illustrative:** Jupiter's and Saturn's
  belt colours and turbulence, the Great Red Spot (held at System II 55° W, converted to System III
  with the IAU rates, so only right within a year or two of 2026), Mars's albedo (a dozen Gaussian
  areas, fixed polar caps), Mercury's mottling, the tints of Venus, Uranus and Neptune.
- **Magnified on purpose.** A medallion is ~26 CSS px (40 when selected), whatever the planet's
  true 3″–60″; the card's portrait likewise. Both say "magnified".
- **Jupiter's moons.** `AE.JupiterMoons` (L1.2 theory: arcsecond-level near the present, degrading
  far from it) at `t − lightTime♃`, the same instant as Jupiter's astrometric `dirS`; without it Io
  is ~6° off along its orbit. Flags come from lines through each moon against the oblate globe
  (stretched to a unit sphere): the line of sight (**transit** in front, **occulted** behind) and
  the Sun ray (**eclipsed** in Jupiter's shadow; otherwise, on the sunward side, its **shadow**
  falls on Jupiter, flagged when that point faces us). Umbra only, moons as points, so contacts are
  within about a minute: the triple shadow transit of 2015-01-24 comes out 06:28–06:53 UT against
  the published 06:28–06:52 (test). Beyond Jupiter's limb the drawings space the moons by
  `1 + 0.6 · ln r` (true side and order, compressed distance); on the disc they are true.
- **Libration.** `AE.Libration` gives the sub-Earth point (elon, elat). The card names its
  direction ("toward the north-east limb", selenographic) and the limb feature whose distance from
  the disc centre shrank most against the mean (Mare Crisium, Marginis, Smythii, Humboldtianum,
  Australe, Grimaldi, Orientale, Bailly). The portrait samples `moon_1024.jpg` through the Moon's
  pole and prime meridian, so phase, libration and orientation (lunar north up) are the model's.
- **Saturn edge-on.** `saturnEdgeOn(t)` scans the sign of `ring_tilt` forward (adaptive steps, then
  a bisection to a day): from 2026, the run of crossings is Oct 2038 to Jul 2039 (three crossings).

---

## 5. The star sky (`data/sky.json`, `js/data/catalog.js`)

- **Stars.** 5,044 Hipparcos stars to magnitude 6 (via d3-celestial), at their **J2000** positions
  (epoch and equinox), the fastest of them moved by proper motion (§5d). The max tier adds 36,367
  more to V 8.0 (§5f).
- **The telescope's aperture gain.** A narrow sky view reaches fainter stars, 2·log10(25°/FOV)
  magnitudes deeper (3.5 at most), and draws faint stars that much brighter, up to the look of a
  mag-2.5 star (brighter stars keep theirs).
- **Colour.** B−V is turned into a colour temperature with Ballesteros' formula,
  `T = 4600 K · (1/(0.92·(B−V) + 1.7) + 1/(0.92·(B−V) + 0.62))`. Planck's law at that temperature
  is then integrated against the CIE 1931 observer (Wyman–Sloan–Shirley fit) into linear sRGB,
  normalised so the brightest channel is 1.
- **Size and brightness.** Both come from the flux relative to the tier's limiting magnitude,
  `10^(−0.4·(m − m_lim))`.
- **Constellations.** The 88 figures come from d3-celestial. The Milky Way is a 2048×1024 raster
  of its outline levels, sampled through `sceneDirToRaDecUv`.
- **Planet glyphs.** Their size and brightness follow the live magnitude from `AE.Illumination`.

### 5a. Guest stars: the supernovae of 1006–1604 (`js/astro/guest-stars.js`)

- **Where.** Each is a fixed J2000 direction, its remnant's position: SN 1006 (Lupus,
  15h02m48s −41°55′), SN 1054 (the Crab, 5h34m32s +22°01′, 1.1° from ζ Tauri, "near" which the
  Song records place it), SN 1181 (Pa 30, 0h53m11s +67°30′; the identification is recent, Ritter
  et al. 2021, earlier 3C 58), Tycho's (0h25m20s +64°08′) and Kepler's (17h30m42s −21°29′). The
  sky is static in EQJ, so precession comes from the Earth's orientation like every star. Alt/az,
  rise, transit and set use Astronomy Engine's user-defined star (`DefineStar` on `Body.Star8`).
- **When and how bright.** Dated as recorded (Julian before 1582): first sighting, peak and last
  sighting. Before the first recorded local day the star is not drawn. From the first sighting to
  the peak it brightens by 1.2 mag (linear); after the peak a template fades it: type Ia (1006,
  1181, 1572, 1604) 0.1 mag/day for 20 days, 0.03 mag/day to day 50, then a tail of 0.0155 mag/day
  (0.025 for SN 1181, seen for 185 days); SN 1054 2.0 mag over its 23 days of daylight visibility,
  then 0.0159 mag/day, so each crosses mag 5–6 near its last recorded sighting (tested). Peaks:
  −7.5, −6, 0, −4, −2.5, each uncertain by about ±1 mag (±0.5 for 1572 and 1604).
- **Drawn** as stars by the star field's own shader (render/extras.js), so they twinkle, redden
  and fade into twilight like the catalogue; a −6 star fades from view only in full daylight.
  **Illustrative:** the light curve between the records. The Chaco Canyon pictograph "may record"
  SN 1054; that reading is debated.

### 5b. Comets: Halley at five apparitions (`js/astro/comets.js`)

- **Elements.** Heliocentric osculating elements {q, e, i, Ω, ω, T} in the ecliptic and equinox of
  **J2000**, one set per apparition, from JPL Horizons: DASTCOM records 90000018 (1066, solution
  SAO/1066), 90000023 (1456), 90000029 (1910), and osculating elements at perihelion integrated from
  record 90000030 for 1986 and 2061. The old solutions go back to Yeomans & Kiang (1981), whose
  tables are referred to **B1950**; Horizons serves them in J2000. For elements quoted in B1950,
  `elementsB1950ToJ2000` rotates the orbit's P and Q vectors: B1950 ecliptic (ε = 23.4457889°) →
  B1950 equator → FK5 J2000 equator (the FK4 → FK5 matrix of Standish 1982) → J2000 ecliptic
  (ε = 84381.448″). Marsden's B1950 elements of 1986 (Ω = 58.1440°) come out within 0.001° of
  Horizons' J2000 set (Ω = 58.8599°): without the rotation the node would be 0.7° out.
- **Motion.** Two-body Kepler propagation around the Sun (k = 0.01720209895): Newton on Kepler's
  equation from Danby's starter (elliptic), Newton on e sinh H − H = M (hyperbolic), Barker's
  closed form (parabolic). Time is TT (Astronomy Engine's ΔT); T is TDB (≈ TT). Each set is used
  within ±548 days of its perihelion, nowhere else (the comet is not drawn).
- **Where it is seen.** Geocentric = comet(t − τ) − Earth(t) (the snapshot's heliocentric Earth),
  the light time τ iterated three times, then the observer's place on the globe taken off
  (`topocentricScene`) and mapped through S: astrometric J2000, like the bodies.
- **Accuracy.** Against Horizons' own ephemeris from the same records: under 0.3′ at all five
  apparitions (11 dates tested), distances within 2e-4 AU. The two-body model ignores planetary
  perturbations over the ±1.5 years and non-gravitational forces. The *absolute* accuracy for 1066
  and 1456 is about a degree (perihelion time and ΔT), shown as 'approximate'.
- **Brightness.** JPL's total magnitude law m = M1 + 5 log Δ + k1 log r with M1 = 5.5, k1 = 8
  (Horizons' T-mag: 5.06 on 1986-03-15, tested). Drawn while brighter than mag 9.
- **Tails** (illustrative, physically guided). The ion tail runs straight along the heliocentric
  radius vector (anti-Sun) at the light-time epoch; the dust tail curves in the orbit plane:
  comet + L·(s·r̂ − 0.55·s²·v̂), lagging behind the motion. Lengths grow as r⁻² inside 2.5 AU,
  0.04/r² AU (ion, ≤ 0.15 AU) and 0.025/r² AU (dust, ≤ 0.08 AU), widths 0.0006–0.0036 AU and
  0.001–0.01 AU. The 3D samples are projected from the observer, so foreshortening is real (the
  Earth passed through the tail on 19 May 1910). Brightness and length are a model, not a prediction.

### 5c. Spacecraft (`js/astro/craft.js`, `data/craft.json`)

- **Data.** JPL Horizons heliocentric geometric ICRF state vectors (TDB) for Voyager 1 (-31),
  Voyager 2 (-32), New Horizons (-98) and JWST (-170), sampled every 4 days (1 day for JWST) and
  every 2 hours within ±6 days of each flyby, then thinned to adaptive knots: an interval is split
  at its worst sample until cubic Hermite interpolation of the knots' positions and velocities is
  within max(1.2e-5 AU, 2e-5 × the distance from the Earth) of every sample (≈ 4″ far out, about
  1,800 km for JWST). 589 knots (365 of them JWST's halo orbit), 32 KB (`scripts/build-craft.mjs`).
- **Accuracy.** Against Horizons' astrometric RA/Dec: Voyager 1 0.0001°, Voyager 2 at Neptune
  0.0007°, New Horizons at Pluto 0.001°, JWST 0.01° (tested). Past the data (2100 for the Voyagers,
  2050 for New Horizons) they coast in straight lines, labelled 'projected'; JWST is not shown after
  2031-11 (its halo orbit is unknown) or anything before launch.
- **Radio time.** One way, for a message sent now: τ with |craft(t + τ) − Earth(t)| = cτ, iterated.
  Voyager 1 passes one light-day in mid-November 2026 (crossing 24 h on 17–18 November). The beam
  points to where its signal comes from now (light-time corrected).
- **DSN.** 'In view of' Goldstone (35.43° N, 116.89° W), Madrid (40.43° N, 4.25° W) or Canberra
  (35.40° S, 148.98° E) when the craft is at least 6° above that complex's horizon (topocentric,
  geometric). A visibility test, not the DSN schedule: Voyager 2, at −60° declination, is only ever
  in Canberra's view.

### 5c′. Satellites: the ISS, Tiangong, Hubble and bright rocket bodies (`js/astro/sgp4.js`, `js/astro/satellites.js`)

- **Elements.** Two-line element sets (TLEs) from CelesTrak's GP service for six objects: the ISS
  (NORAD 25544), Tiangong's Tianhe core (48274), Hubble (20580) and three SL-16 (Zenit-2) second
  stages (22285, 25407, 31793), in `data/tle.json` (`scripts/fetch-tle.mjs`; the deploy refreshes the
  staged copy daily, the page never goes online for it). Every set is checked: both checksums, the
  catalogue number, near-Earth (period < 225 min), under 30 days old when fetched.
- **Propagation.** Near-Earth SGP4 as revised by Vallado, Crawford, Hujsak & Kelso (2006,
  "Revisiting Spacetrack Report #3", AIAA 2006-6753), with the WGS-72 constants the element sets
  are fitted with: secular J2/J4 and drag (`bstar`), long-period J3, Kepler's equation for the
  true longitude, short-period J2 corrections; the perigee < 220 km simplification and the
  < 156 km atmosphere fix are kept. SDP4 (deep space) is not implemented: such orbits are rejected.
  **Verified** against Vallado's published TEME vectors for every near-Earth case of
  `SGP4-VER.TLE` (00005, 06251, 22312, 28057, 28350, 28872, 29141, 29238, 88888; 158 rows): within
  0.01 mm in position and 0.001 mm/s in velocity (`test/astro.sgp4.test.mjs`).
- **Frames.** SGP4's TEME (true equator, mean equinox of date) becomes Earth-fixed through GMST
  (IAU 1982, Vallado's `gstime`, with UTC for UT1: ≤ 0.4 km at the equator); polar motion (≈ 10 m)
  is ignored. The observer stands on the WGS-84 ellipsoid (geodetic latitude, height). For the
  scene, the topocentric vector goes through the snapshot's `earthMatrix` = S·PN·Rz(GAST)·Sᵀ, so
  EQJ = PN·Rz(GAST − GMST)·TEME, i.e. TEME is turned by the equation of the equinoxes and the
  precession–nutation matrix, as it should be. Between two snapshots the satellite moves with
  time while the Earth's orientation is the snapshot's: against the stars that costs ≤ 7.5″
  (0.5 s of the Earth's turn); against the drawn horizon and globe nothing.
- **Sun and shadow.** The Sun from the Astronomical Almanac's low-precision formulae (mean
  longitude, mean anomaly, equation of centre, obliquity of date; ≈ 0.01°, tested against Astronomy
  Engine to 0.02° and 2e-4 AU). The satellite is lit by the fraction of the Sun's disc the Earth's
  disc leaves uncovered, both seen from the satellite (`shadow.discVisibleFraction`: Sun radius
  asin(R☉/d), Earth radius asin(6378.137 km/r)): a penumbra-correct fade over a few seconds. No
  atmosphere is added to the Earth's disc; real satellites redden and fade a few seconds earlier
  and later than this geometric edge.
- **Brightness (approximate).** m = m₀ − 15.75 + 2.5·log10(ρ² / f), ρ the range in km and
  f = (1 + cos φ)/2 the illuminated fraction of a diffuse sphere at phase angle φ (Sun–satellite–
  observer), so m₀ is the magnitude at 1000 km, half lit (the McCants / Heavens-Above convention),
  minus 2.5·log10 of the sunlit fraction; nothing in the umbra. Standard magnitudes: ISS −1.8,
  Tiangong −0.6, Hubble +2.2, the Zenit stages +2.3 — estimates good to about ±0.5 mag; attitude,
  solar-panel glints and tumbling change the real brightness by a magnitude or more. Atmospheric
  extinction is applied by the star shader in sky view, not in the pass list.
- **Staleness.** TLE positions drift by a few km a day (along-track mostly, more after a reboost or
  under high solar activity), so a satellite is drawn only within 14 days of its elements' epoch,
  is flagged approximate after 3 days, and its card gives the elements' date and age.
- **Passes** (worker): rise and set found on 60 s steps and bisected to 0.5 s; inside, 5 s samples
  of 'visible' — at least 10° up, at least half the Sun's disc on it, the Sun at most −6° (civil
  twilight's end) — refined by bisection; the peak by golden-section search on altitude. A pass is
  listed when its visible part lasts at least 60 s. Times inherit the elements' error: tens of
  seconds after a few days for the ISS. Geometric altitudes (≥ 10°, refraction ≤ 0.1°).

### 5d. Proper motion and the precessing pole (`js/data/catalog.js`, `js/astro/precession.js`)

- **Data.** Proper motions come from Hipparcos, the New Reduction (van Leeuwen 2007; the NASA
  HEASARC table, `scripts/build-stars.mjs` → `data/raw/hip2.json`). sky.json carries `pm` (μα·cos δ
  and μδ, mas/yr) for the 1,183 base stars moving at least 100 mas/yr; slower stars drift less than
  1.7′ per millennium and stay at J2000.
- **Model.** Linear motion in the tangent plane, renormalised:
  `p(t) = normalise(p₀ + t·(μα*·ê_α + μδ·ê_δ))`, t in Julian years from J2000.0, updated in whole
  years (render/sky.js, per snapshot). Radial velocities are not in Hipparcos, so the foreshortening
  of a star's motion as its distance changes is ignored. Arcturus in the year 1000 sits 0.64° from
  its J2000 place, and within 1′ of a rigorous space-motion calculation that includes its −5.2 km/s
  radial velocity (tested); α Centauri moves 1.03° per millennium. Constellation endpoints on a
  moving star (snapped within 0.03° at decode) and star-name labels move with it.
- **The pole and the equinox of date.** `poleOfDate(t)` and `equinoxOfDate(t)` apply Astronomy
  Engine's `Rotation_EQD_EQJ` (IAU 2006 precession, IAU 2000B nutation) to the true pole and the
  true equinox of date: the same pole as the snapshot's `earthMatrix·ŷ` (tested to 1e-6°). Polaris
  is 6.21° from it in 1000, 0.74° in 2000, 0.63° in 2026, 0.46° in 2100 (closest, 2102) and 5.05° in
  3000. The March equinox point leaves Pisces for Aquarius between 2597 and 2600 (IAU boundaries).
  The star card gives a star's distance from the pole of date when it is within 20°.
- **The precession circle (illustrative).** The full 25,772-year circle is drawn as a turn about the
  J2000 ecliptic pole at a fixed obliquity (23.4393°) and a constant 50.287″/yr. Over 1000–3000 it
  agrees with Astronomy Engine to 0.03° (tested); far from the present the obliquity swings
  (22.1–24.5°) and the ecliptic moves, so the pole stars of other ages (Thuban 2830 BCE, within 0.2°;
  Errai ≈ 4100; Alderamin ≈ 7500; Deneb ≈ 10,200, 7° off; Vega ≈ 13,700, 5° off) are labelled
  illustrative. The 1000–3000 track with century ticks is Astronomy Engine's own.

### 5e. Star cards: designations, distance, 'the light left …' (`js/astro/stars.js`, `js/astro/lighttime.js`)

- **Data.** `data/starinfo.json` (built with sky.json): the parallax and its error for every base
  star (Hipparcos New Reduction), and the proper name, Bayer letter, Flamsteed number and variable
  name from d3-celestial's starnames. Designations print with the IAU genitive (α Orionis, 58 Ori).
- **Distance.** d = 1000/ϖ pc (ϖ in mas), 1 pc = 3.2616 ly, with σ_d = d·σ_ϖ/ϖ. A parallax under
  3σ (or ≤ 0) gives only a lower bound ('too far for Hipparcos to measure'). Betelgeuse: 6.55 ±
  0.83 mas, about 500 ly ± 13 % (interferometric and modern estimates are nearer 550–650 ly; the card
  says 'about' and shows the error). Deep (max-tier) stars ship their parallax without an error; a
  typical 1 mas is assumed and the card says so.
- **When the light left.** The simulated year minus the light-time, rounded to what σ supports: the
  year itself (σ < 1.5 yr, under 100 ly), the decade (σ < 8 yr), the century (σ < 80 yr), else
  'about N years ago, give or take'. A moment of history is quoted only within that uncertainty
  ('around the 1500s — when Copernicus put the Sun at the centre'); past 5,000 years, an event
  within 10 % of the light-time or the first one after the light left ('before people painted the
  first cave art').
- **Kind (illustrative).** Colour words and a spectral letter from B−V (B < 0, A < 0.3, F < 0.58,
  G < 0.81, K < 1.4, M), and giant or supergiant from the absolute magnitude against a rough main
  sequence (supergiant: M_V < −3.5 and 3 mag over it; giant: 2.5 mag over it). Real classes come
  from spectra.

### 5f. Deep-sky objects and the max tier's deeper stars (`js/astro/dso.js`, `render/dso.js`)

- **Data.** `data/dso.json` (`scripts/build-dso.mjs`, 10 KB): the 110 Messier objects (positions,
  magnitudes and sizes from d3-celestial's messier.json; the Orion Nebula's position corrected to
  the catalogue value) and 30 showpieces (the Magellanic Clouds, ω Centauri, 47 Tucanae, the Carina
  Nebula, the Double Cluster, …) hand-entered from NGC/IC values; distances (SEDS, NED, Harris
  2010) and position angles (RC3/NED) rounded. Positions agree with published J2000 values within
  0.05° (tested for nine objects). Distances are uncertain by 10–30 % (galaxies more): the light-time
  line says 'about'.
- **Visibility (illustrative).** An object counts as fainter than its total magnitude by
  0.8·log10(major axis in ′) (M31 3.4 → 5.2, M13 5.8 → 6.8, the LMC 0.9 → 3.2) and is compared with
  the stars' own limit at its place (twilight, moonlight, light pollution, the aperture gain), which
  makes most Messier objects telescope-only. It must also stand out from the sky behind it: its mean
  surface brightness in natural-sky units (×3.5 for galaxies and globulars, whose light crowds toward the
  middle; at most 1.5, the Milky Way's, for objects over 30′, whose catalogue magnitudes count the stars
  in them), over the sky's excess there plus the twilight's light, is the contrast c, and the object is
  drawn by `smoothstep(0.05, 0.30, c·2^(1.5·gain))` (`dsoContrast`). So the Carina Nebula comes with
  the Milky Way, some 12–14° of Sun after sunset, and is gone by Bortle 7; the Clouds end at Bortle 5–6;
  the telescope brings the bright ones back. The thresholds are fitted to common experience.
- **Drawing (illustrative).** True size and position angle; per-type profiles (exponential disc and
  bulge, King profile, ring, fbm noise) kept to faint grey smudges, with structure (arms, resolved
  stars, noise octaves) fading in only as an object grows past ~20 px. Asterisms are not drawn.
- **Deeper stars (max).** `data/stars8.json` (`scripts/build-stars.mjs`): the 36,367 stars of
  d3-celestial's stars.8 (Hipparcos, V 6.01–8.00) not in the base catalogue, with their parallax. The
  max tier appends them to the star field (`mergeDeepStars`; base indices unchanged), so a dark
  wide field reaches the naked eye's 6.5 and the aperture gain reveals real stars to V 8 (≈ 1 per
  square degree; the Beehive's members at a 1° field). Their proper motion is not applied.

---

## 6. Refraction, extinction, twilight, exposure (`js/astro/photometry.js`)

- **Refraction.** `refractionDeg(h)` uses the Sæmundsson formula for a true altitude h,
  `R = 1.02′ / tan(h + 10.3°/(h + 5.11°))`, clamped at −1° and tapered to 0 at the nadir.
  `refractionDeg(0) ≈ 0.483°`. It mirrors Astronomy Engine's `Refraction('normal', h)` exactly, so
  the 'frame' pass and `AE.Horizon(…, 'normal')` in the tables agree.
- **Refraction in the sky view.** The sky view draws apparent positions. Every direction at
  infinity (stars, Milky Way, constellation lines, grids of the celestial sphere, trails, the Sun,
  planets, Baily's beads, the selection reticle) is lifted toward the zenith by `k·R(h)`, keeping its
  azimuth: `refractLift` in `REFRACT_CHUNK` (`shaders/sky.glsl.js`), with `k` the view blend (0 in
  orbit view), and `liftByRefraction` in JS for picking, labels and the flare, the same formula.
  The shader turns the direction by `k·R` itself instead of going through the sine and cosine of an
  altitude: GPU inverse trigonometry is good to about 10⁻⁴ rad, which drew low planets some 14″ (17
  pixels in a 0.2° telescope field) off their labels.
  The alt-az grid is not lifted: it is drawn in apparent coordinates already. The Moon, a 3D mesh,
  is lifted vertex by vertex about the camera, which also flattens it near the horizon. The Sun's
  disc is flattened per fragment: each fragment's apparent altitude goes back to true altitude
  through Bennett's formula `R = 1′ / tan(h + 7.31°/(h + 4.4°))` (`refractionFromApparentDeg`, the
  inverse of Sæmundsson to 0.1′ above −0.6°), relative to the centre. At the horizon the vertical
  diameter shrinks by about a fifth and the lower limb is squeezed most. Result: at
  `SearchRiseSet`'s sunset (Paris, 2026-11-03 16:27:08 UTC) the geometric centre is at −0.83° but
  the drawn upper limb sits on the horizon (within 0.1°, tested), where it used to be drawn 0.84°
  under the ground. The lift is physical (the standard 'normal' refraction, 10 °C, 1010 hPa); the
  eclipse geometry (`obscurationAtObserver`) stays unrefracted, which is off by the differential
  refraction across the discs (≲ 0.1° at the horizon) for an eclipse on the horizon.
- **Airmass.** Kasten–Young (1989). It feeds `extinctionMag` (k = 0.2 mag per airmass) for
  Tonight's visibility notes.
- **Twilight classes** by solar altitude:

  | Solar altitude | Class |
  |---|---|
  | above −0.833° | day |
  | to −6° | civil |
  | to −12° | nautical |
  | to −18° | astronomical |
  | below | night |

  The world map (§6c) draws the same boundaries across the whole Earth as contour lines.

- **Sky-view exposure.** It blends from 1 in orbit view (skyBlend 0) to these curves in sky view:
  - stars: `min(max(1 − smoothstep(−18°, −4°, h☉), eclipse term), sky term)`;
  - planets: `max(0.15, 1 − 0.85·smoothstep(−8°, 4°, h☉))`;
  - Milky Way: `1 − smoothstep(−20°, −10°, h☉)`.

  Stars fade with the dawn. A planet also has to be brighter than the daylight's limit, a table by the Sun's altitude
  (`planetLimitMag`: −3.8 at 12°, −2.9 at 0°, −2.1 at −2°, 0.6 at −6°, 6 at −12°; in an eclipse the stars' limit below, if that is
  fainter): at the limit it is the smallest of sparks, and it grows to its night size as the limit passes it. So by day Venus alone
  is there, Jupiter comes out some ten minutes after sunset and Mercury in civil twilight's last. The sky term is the
  exposure that puts the star limit at the night sky's own zenith limit (§6a: the Moon and light
  pollution). The daylight dome is the Preetham–Shirley–Smits analytic sky driven by the true Sun.
- **Star limit.** The star shader shows stars to `lim = −1 + (m_tier + 1)·√e` for star exposure
  `e`, where `m_tier` is the tier's dark-sky limit (5.0 / 6.0 / 6.5); `starLimitMag` and
  `starExposureForLimit` convert both ways. A star of magnitude m is drawn at
  `smoothstep(lim + 0.35, lim − 0.45, m)·smoothstep(0, 0.04, e)` (`starVisibility`). Star names use
  the same curve, so a name never outlives its star; constellation names need `e ≳ 0.3`.
- **Totality's stars.** The eclipse term is specified in magnitudes, so every tier shows the same
  stars. The photosphere left shines `L = (1 − obscuration)^1.4` of full (limb darkening makes the
  last crescent dimmer than its area). On top of the totality sky's own 10⁻⁵ of daylight, the limit
  is `m = 2.0 − 1.25·log10(1 + L / 10⁻⁵)`, since against a bright background the threshold flux grows
  about as √B. In totality that is magnitude 2.0: the planets and roughly the first- and
  second-magnitude stars. Real totality skies reach about 1.5 to 3 with the umbra's size and haze,
  so 2.0 is a mid value. At 10⁻⁴ of the sunlight left (Luxor: about 20 s before second contact) only
  Sirius-class stars show (m ≈ 0.7). The old term reached magnitude 5.7 on high (the Beehive
  cluster) and started 2.8 minutes before second contact. The Milky Way stays a function of h☉
  (dark only at night). The frame loop uses the same star exposure to decide whether twinkle
  needs frames.

- **Daylight colour** (display grade). Preetham's clear sky lands high on ACES's curve, which
  bleached it to a grey-blue of about 30 % saturation. `skyGrade` (`TWILIGHT_CHUNK`) takes the
  daylight term to 0.72/0.72/0.80 of its light with 35 % more chroma, fading in from a Sun 4° up to
  16°. Lower Suns, twilight and totality (where the daylight term is 0) are untouched.
- **Low Sun.** Preetham keeps the forward-scattered (Mie) glow of a setting Sun nearly white,
  and on screen that glow washed the reddened disc out to cream. The sky view corrects it:
  - below 12°, the Mie lobe and the glare are tinted with the Sun's own extinction colour (`extinctionRGB` in
    `render/bodies.js`, k = 0.10/0.17/0.30 mag per airmass in R/G/B, normalised to red) to the power 0.6: scattered
    light has come through less air than the disc's;
  - below 12°, the sky's highlight knee drops toward luminance 0.4, so the aureole keeps its hue
    under ACES. It lets go again between −4° and −9°, when the glow in the west has become weak: let go at sunset, the
    afterglow grew twice as bright and paler for ten minutes, where it should only sink and redden;
  - the sky's own glare falls to a third from a Sun at 38° down to 12°, and the disc's glow (`bodies.js`) takes over. The eye is
    dazzled by the logarithm of the light, so that glow follows the square root of the Sun's extinction: it shrinks steadily to the
    horizon, gold where the disc is red;
  - the disc is never drawn dimmer than 1.0 in display light at 2.5° and 0.7 on the horizon, with its glow two to three times the
    brightest low sky, in its own hue: its extinction alone left it darker than that sky below about 1.3°;
  - the Sun's disc covers the sky behind it, as the real disc outshines the air in front of it;
  - there is no lens flare on the ground (from space only; the diamond ring keeps its starburst): nothing
    lies over the Sun there. Light far past white gives up its hue (`filmOf`, render/film.js), so the Sun is
    never shown darker than the glare round it.

  The disc then reads pale gold at +1.5° and orange below +0.5°.
- **Twilight.** The dome's blue falls as `e^−(s/7°)^1.5` with the Sun's depression s: a real zenith loses a factor of a hundred from
  sunset to −6°, which the eye takes as a slow fading. City light and moonlight are there all along and join it as a root of
  squares, so nothing grows lighter again after sunset.
- **Height** (`uThin`, `uDip`). From a place m metres up the air above is less by `1 − e^(−m/8000)`: the zenith is darker by about that share,
  least in the blue, and the horizon clearer. The horizon lies `2·√(m / (2·7/6·R))` below eye level (1.8° from 3700 m), refraction
  included: the sky, the mist, the clouds and the sea's edge end there, the skyline goes down to it, and the Sun sets and leaves the
  summit that much later. A plain at that height hides it again.

- **The ground in twilight and moonlight** (`GROUND_FRAG`, display-referred, illustrative). The
  land's skylight follows the dome's own twilight factor, `smoothFall(4°, −1°, h☉)·e^(h☉/5.5°)`, in
  a blue-grey: about 0.025 at −3°, 0.015 at −6° and 0.003 at −12° (linear, before ACES), gone by
  −17°. The horizon haze band above it gets more of the same light, so the horizon stays about
  twice as bright as the land and still reads. A bright Moon silvers the land: its brightness
  `√(10^(−0.4(m − m_full)))` (m_full = −12.7), times `√sin h☾`, times the sunlight left on it in a
  lunar eclipse, only once the daylight has gone. These levels are tuned to read on a display, not
  measured. On a portrait screen the sky view's default look is 25° up (15° otherwise) when the
  link carries no camera, so the ground takes less of the screen.

- **Real surroundings** (`js/geo/scenery.js`, `js/render/scenery.js`; layer "Real surroundings", on by
  default). The ground is the place itself, from open map data fetched when the sky view opens there:
  - *terrain*: Mapterhorn elevation. At 45° latitude it has 27 m per sample to at least 14 km (7 km on
    the low tier), then 220 m per sample to at least 55 km; the mesh ends at 105 km and holds the last
    known height past the data. Heights drop by `d² / (2·(7/6)·R)` for the Earth's curvature with
    standard refraction;
  - *buildings*: OpenStreetMap outlines extruded to their mapped heights within 0.9–2.4 km (per
    tier); a roof's shape is invented and stays within the mapped height. Where nobody mapped a height the tiles say 5 m for all; those get an **estimate**
    from the footprint and from how much of the ground around is built on (a shed one storey, a dense
    old quarter four or five);
  - *buildings the map lacks*: volunteers have drawn every house in Paris and one in ten in Ho Chi Minh City. In
    Africa, South and South-East Asia and Latin America, and elsewhere where the map shows streets but few houses,
    footprints found by machine in satellite pictures (Google and Microsoft, merged by VIDA, 2023–24) are added within
    0.5–1.6 km (per tier): not over a mapped building, street or water, not below a confidence of 0.68, and not where the map
    already covers 82 % of what was found (it is complete there, and the rest is mostly courts and tents). Their
    outlines are simple boxes, a metre or two off;
  - *heights seen by satellite* (Google Open Buildings 2.5D Temporal, 2023, 4 m; Africa, South and South-East Asia, Latin
    America; medium tier and up) replace the estimate within about 560 m: the median over the outline. (A walk goes on with the heights it has; others only add houses farther off.) Against 32 000
    surveyed buildings of 7 cities: median error 3.7 m; under 25 m about 3 m, one storey, no better than a good guess for
    a single house; 25–80 m right on the whole (35 m reads 34.8, 54 m reads 59); above 80 m too low (the data ends at 100 m);
  - *water, woods, parks, beaches and streets*: OpenStreetMap areas and street lines with a typical width per
    street class (at an open shore the ground's last metres down to the water have the slope of a beach or a bank: §6b, "Sea and surf"); farther out, the colour of the Sentinel-2 cloudless 2016 mosaic
    (where it never saw an island and is blank, `dropBlanks`, the ground stays plain; from 53° of latitude on such white is taken for the ice it mostly is);
  - *shops, cafés and banks* stand in the houses the map has them in; bus stops, bins, bollards, bicycle racks, post boxes,
    telephones, shelters and statues where it has those. Only in districts whose shops nobody has mapped are some made up;
  - *weather*: §6b, "Weather in the sky view".

  **Decoration, not data**, made plausible by region, climate and season and placed only where map or satellite leave
  room: façades, roof shapes, balconies, the look of shops and their (wordless) signs, which windows are lit, street lamps, poles and
  wires, road paint, fences and other street furniture; every single tree, shrub, blade of grass and flower (mapped woods,
  parks and lawns and Sentinel-2's greenness say where green is, not which plants); petals, leaves and
  dust in the air; when leaves turn and grass withers (from latitude, height and the usual rains, not from this year's weather); the everyday mist; how each weather is lit and tinted (`js/render/moods.js`), far cloud towers, the drift of fog banks, frost, icicles and
  snow drifts (from the measured cold, snow and wind); the plaster colours (leaning toward a mapped building colour). The real air's fog and haze
  (§6b) veil the land and the sky behind it alike.

  The viewer stands 1.7 m above the ground at the nearest open spot (at most about 155 m from the given
  coordinates, never inside a building) and can rise. The sky stays computed for the given coordinates:
  the difference is at most 5″. Key light is the Sun or, after dusk, the Moon, at its true direction,
  with shadows of buildings and trees to 2.6 km whose edges soften with the caster's distance (about 1.7 times
  as wide as the Sun's own disc makes them, for the look), and of the mountains everywhere: a spot is in shade while the light stands below the terrain's
  horizon as seen from there, 16 directions, about ±0.4° soft. Higher ground sees farther round the Earth: 0.032°·√h (m),
  so peaks catch the Sun first and keep it longest; their rose is a palette, not computed extinction: weak and deep at first, gold by 8°.
  What water mirrors is the disc: none of the Sun behind a cloud (and shadows fade with it), and of the Moon no more than its disc
  as drawn, in its own extinction colour, and only as the twilight goes (−5° to −10°). On the medium tier and up light
  probes carry sky light and light off sunlit ground, walls (in their drawn colours), lamps and open shops into the shade (one height per place, so nothing passes
  under bridges or through windows), and a screen-space pass adds soft ambient occlusion where surfaces meet (at most
  30 %, less in sunlight), reflections in water and in streets the real rain has wetted, and beams of light in the mist. The colours of each hour (sky
  light, mist, the grade of the picture) are artistic, keyed to the Sun's altitude. So is the cloud one falls through
  between the globe and the street: it stands for no weather, and is lit by that place's Sun, Moon and city.

  The skyline (terrain and roofs from the current eye height, 2048 azimuths, linear in between)
  replaces the flat horizon for the labels, picking and the flare, so nothing behind a building is still
  clickable or flaring. **The almanac, the rise and set times, the Sky panel's up/down and the beams
  keep the mathematical horizon**: in Zermatt the Sun goes behind the mountains long before the
  printed sunset. Turn the layer off for the flat horizon.

- **Plain ground** (`js/geo/horizon.js`). Without data, network or the layer, and past ±85° latitude,
  the ground is flat and unadorned. The one shape in it is open water in the azimuths whose
  far ground (6–30 km out) is water on the ocean mask the globe already loads, with a Fresnel sky
  reflection and an analytic glitter path under the Sun and the Moon (Cox–Munk slopes, variance 0.02:
  one calm wind).

## 6a. Night-sky brightness, light pollution and night vision (`js/astro/skyglow.js`)

The night sky has its own light: airglow, the Moon's scattered light and the glow of cities.
`computeSkyglow` fills `snap.skyglow` after every snapshot (the frame loop owns the site) and
`js/render/shaders/skyglow.glsl.js` evaluates the same model per direction. Brightness is kept in
natural-sky units R = B / B_nat, where B_nat ≈ 54 nL is a dark site's moonless zenith
(22.0 mag/arcsec²), so a direction's SQM reading is `22.0 − 2.5·log10 R`.

- **Units.** `B(nL) = 34.08·exp(20.7233 − 0.92104·V)` for V in mag/arcsec² (KS91 eq. 1).
- **Natural sky** (physical). Airglow brightens toward the horizon as it is seen through more of
  its layer: `R = X·10^(−0.4·k·(X − 1))`, `X = (1 − 0.96·sin²Z)^−½`, k = 0.172 (KS91 eq. 2). That is
  1 at the zenith and about 2.7 at the horizon.
- **Moonlit sky** (physical, Krisciunas & Schaefer 1991 eqs. 15–21):
  `B = f(ρ)·I*·10^(−0.4·k·X(Z_moon))·(1 − 10^(−0.4·k·X(Z)))`, with
  `f(ρ) = 10^5.36·(1.06 + cos²ρ) + 10^(6.15 − ρ/40)` (Rayleigh plus Mie, ρ ≥ 10°) and
  `I* = 10^(−0.4·(3.84 + 0.026·|α| + 4·10⁻⁹·α⁴))` for phase angle α. A lunar eclipse scales I* by the
  Moon's unshadowed light (plus 2·10⁻⁴ for the copper Moon). A full Moon at 60° makes the zenith
  about 17.9 mag/arcsec²; a quarter Moon about 10× less.
- **Light pollution** (an estimate). Each city of population P in `data/cities.json` within 300 km
  adds Walker's law (1977), `I = 0.01·P·d^−2.5` at 45° toward the city, relative to the natural sky.
  Walker's law diverges near a city, so it is combined harmonically with a city-core cap
  `40·(P/10⁶)^⅓` (city-centre readings grow slowly with size: about 19.5 for 15 000 people, 18.0 for a
  million, 17.2 for ten million). With a nearness `n = r²/(r² + d²)` (urban radius
  `r = 0.006·√P` km), the city adds `W·(n + 0.35·(1 − n))` at the zenith and
  `W·(1.6·n + (1 − n)·(0.3 + 3.1·lobe))` at the horizon in each of 16 azimuth bins, with
  `lobe = ((1 + cos Δaz)/2)^(2 + 10·(1 − n))`. Between them the dome falls from the horizon to the
  zenith value as `(e^(−h/34°) − e^(−90°/34°)) / (1 − e^(−90°/34°))`, which puts a distant city's
  45° value back on Walker's law. The shape is Garstang-like but fitted, not modelled. Calibration: Ho
  Chi Minh City, Paris and New York come out Bortle 9 (SQM 16.6–17.7); Paranal and Mauna Kea Bortle 1.
- **… and the night map as a floor** (`raiseByMap`). The list holds large cities only, by the people
  inside their limits: Miami, Tampa or Bordeaux are not in it. So the light around the place is measured
  on the globe's own night map (the 4096 or 2048 one, re-read once a place by `readNightMap`): a texel of
  linear red L more than 0.012 (moonlit desert, snow and sea stay under that) and of A km² adds
  `0.10·A·(L − 0.012) / (1 + (d/10 km)^3.5)` at the zenith, out to 150 km, and to the horizon like a small
  city in its direction; the brighter of the two estimates counts. The constants are a fit to zenith
  readings commonly quoted for some forty places between Paris and the Atacama (approximate figures, no cited
  catalogue), with a scatter of about ±0.5 mag (±0.6 on the 2048 map); the map saturates over the largest centres, where the cities' law takes over. Miami Beach
  comes out Bortle 8 (18.3), Bordeaux 8, Zermatt 4. A place H above the sea sees light from more than
  about 12 km away weakened by e^(−H/2.5 km), since much of it is scattered below: Teide still comes out too
  bright by about a magnitude.
- **Past centuries** (`eraLight`). The estimate is scaled by the light there was: none before 1880, then
  growing by 4 % a year (0.13 of today's in 1965, 0.35 in 1990) up to 2016, and today's ever after. A chosen
  Bortle class holds in every year.
- **Sky darkness setting.** 'Auto' uses these estimates. A Bortle class 1…9 uses a uniform dome at the
  class's representative SQM (21.995, 21.94, 21.79, 21.09, 20.0, 19.22, 18.66, 18.09, 17.4), with the
  horizon 1.6× the zenith. 'Pristine' has no artificial light. The setting is persisted, and a link
  carries it as `sky=`.
- **Bortle class** from the moonless zenith SQM, by the lower bounds 21.99, 21.89, 21.69, 20.49,
  19.50, 18.94, 18.38 and 17.80 for classes 1…8. A reading below 17.80 is class 9.
- **Limiting magnitude** (`photometry.limitingMag`): `m = 7.93 − 5·log10(10^(4.316 − SQM/5) + 1)`.
  This is the Schaefer-type fit behind Unihedron's SQM → NELM conversion: 6.6 at 22.0, 6.1 at 21.0,
  4.1 at 18.2. The zenith value caps the star exposure (above), and the star shader moves each
  star's limit by its own sky's limit minus the zenith's. So stars near the Moon and under a light
  dome go first. The Sky panel says 'Bortle 8 · limiting mag 4.1' once the Sun is 15° down, text
  mode included.
- From space the band is drawn at a gain of its own, and not at all in fields under 6° (the view from L1), which are filled by the
  sunlit Earth.
- **Milky Way and zodiacal light** fade with the local excess over the natural sky,
  `Δm = 2.5·log10(R / R_nat)`. The Milky Way is scaled by `1 − smoothstep(0.1, 3.4, Δm)`, so it is gone
  by about Bortle 6–7 or under a full Moon. The zodiacal light uses `1 − smoothstep(0.1, 1.5, Δm)`,
  so it shows at Bortle 1–4 without the Moon.
- **Zodiacal light and gegenschein** (medium tier and up). These are drawn in the Milky Way pass
  from Leinert et al. (1998, A&AS 127, 1) Table 17, in S10 units (1 S10 = 27.78 mag/arcsec², so the
  natural sky is about 205 S10): 19 helio-ecliptic longitudes |Δλ| by 11 latitudes |β|, interpolated
  bilinearly in log brightness (`skyglow.js` `zodiacalS10`; the shader reads the same table from a texture). The eight blank
  cells within about 12° of the Sun are extrapolated; they are never seen at night. Only the excess
  over the ecliptic poles' 77 S10 is drawn, since the natural sky already contains that. So the cone
  leans along the ecliptic, about 3–4 times brighter there than at the same distance straight above
  or below the Sun, and the gegenschein is the table's broad bump opposite the Sun. The display gain
  puts the band 90° from the Sun at the edge of visibility and the cone 30° from it at about the
  Milky Way's brightness, faded by extinction toward the horizon and by twilight.
- **Airglow colour** (illustrative). The horizon airglow band leans from blue-grey toward the green
  of the 557.7 nm [O I] line under a dark sky (the dark-sky gate at the zenith), subtly, since night
  vision is nearly colourless.
- **The dome and the ground** (display mapping, illustrative). In sky view at night, the dome adds
  the moonlit sky (blue Rayleigh light, a white Mie aureole round the Moon) and the light dome
  (sodium/LED orange) as `0.0029·R^0.6` in display units. A city's R ≈ 100 reads as a dim orange sky;
  a full Moon's R ≈ 40 reads as a deep slate blue; R ≲ 5 vanishes in ACES's toe. The ground takes
  the Moon's and the cities' light at the same scale. The ground's fades out between h☉ = −12° and −4°; the dome's is hidden by the twilight (§6). Overhead city light leans to blue, less the
  greater the city: a choice of mood; real ones are greyer. A closed deck gives the lamps back about twice as bright, and warm.
  Under them lies the darkest sky's own light, (0.0065, 0.0085, 0.0140) or about sRGB (10, 11, 16),
  so a moonless sky stays lighter than the land; it joins as a root of squares, so it adds nothing
  visible to a city's or a full Moon's sky, and dusk fades into it without brightening again.
- **The Moon's glare** (illustrative). While its disc is under 8 CSS pixels in radius, the night Moon
  is drawn at 8× without the highlight knee, inside a close halo (0.5° e-folding), so it outshines
  the planets as it does to the eye. Both ease out by 30 pixels, where its face shows, by day and
  behind cloud. In a lunar eclipse the gain follows the logarithm of the sunlight left and keeps 60 % in totality.
- **Night vision** (illustrative). `adaptingLuminance` adds three parts:
  - the twilight sky's zenith luminance, interpolated in log10 cd/m² through −4.6, −2.6, 0 and 2.2
    at h☉ = −18°, −12°, −6° and 0° (dimmed by a solar eclipse);
  - the night sky (1 nL = 10⁻⁵/π cd/m²);
  - in towns, 0.01 cd/m² per unit of artificial zenith light, for lit streets.

  `scotopicWeight` falls from 1 to 0 across the mesopic range 0.005–3 cd/m² (smoothstep in log L).
  In sky view the final pass (medium tier and up) mixes dim pixels toward their rod luminance
  `0.06·R + 0.56·G + 0.38·B`, tinted blue (0.86, 1.0, 1.40), by up to 50 % of that weight. Bright
  stars and planets keep their colour, and so does the Moon, eclipsed or not: its shader solves the grade backwards. A dark site is fully scotopic; a city centre stays
  mesopic. There is no dark-adaptation timer.
- **Chromatic scintillation** (illustrative, high and max tiers). Dispersion splits each colour's
  path through the turbulence, so bright low stars flash colours. The star shader adds per-channel
  phases `(0, 0.9, 1.7)·X` (Kasten–Young airmass) to a ~3 Hz tone, with amplitude
  `0.45·smoothstep(1.5, 40, F)·(1 − sin h)²` (F = flux relative to magnitude 2.5) around a constant
  luminance. Sirius on the horizon cycles through green, pink and orange. Reduced motion turns
  twinkle off, and twinkle-only frames stay capped at 30 Hz.

---

## 6b. The globe's night side, seasons and clouds: moonlight, city lights, snow, aurora (`js/astro/geomag.js`, `js/geo/seasons.js`, `render/earth.js`, `render/aurora.js`, `render/aurora-sky.js`)

### Moonlight and moonglint (perceptual)

- **Moonlight.** The night hemisphere is lit toward the Moon: `albedo·(0.002 + 0.02·K·max(N·M, 0))`
  in a cool, desaturated tint, where M is the direction to the true Moon (`snap.moonPosS`) and
  `K = phaseFrac × eclipse.moonLitFraction` (AE's illuminated fraction, and zero in a total lunar
  eclipse). The 0.002 floor stands for starlight and airglow. The geometry takes care of the phase
  too: at new Moon the Moon stands over the day side, so the night side goes black and the cities
  stand out. Real moonlight is about 4·10⁻⁶ of sunlight; the 0.02 is a perceptual gain, like the
  clearer-than-life haze. The cloud deck gets the same term (wrapped, as clouds are volumes).
- **Moonglint** (Medium and up). The ocean's GGX sheen lobe (α 0.2) plus a soft core (α 0.09),
  evaluated with M instead of the Sun, times `0.6·K`, on open water outside clouds on the night
  side: the silver path of astronaut photos. Only its core can reach the bloom threshold. Toward the limb, where such
  lobes grow without end, it is held to half the cosine of the angle one looks down at: never brighter than sunlit snow.

### City lights at close zoom (illustrative below a texel)

Magnified (lod < 0), the night map is read with the 4-tap cubic B-spline instead of bilinear, on the
4096 and 8192 map alike. Below lod −1.5, an Earth-fixed point field (2×2 cells per texel, one hashed
point each, normalised so each cell keeps its energy, radius never under a pixel) breaks the blobs
into grain: invented detail, faint, and gone before the texels shrink to a couple of pixels.
Texels whose brightest channel is near 1 (clipped cores, about 4.6 % of the lit texels) get up to
2.5× more light, so city centres bloom harder than suburbs. A per-cell jitter of ±0.015 in the Sun's
cosine (about ±0.9°) switches lights on progressively across the terminator. In a solar eclipse they
answer to the daylight that is left, in powers of ten: with the fraction f of the Sun's face, f^1.4 of the light
(§6). Under a high Sun the first show below about 4 %, half of them near 0.4 %: in and close around the umbra, never
in the penumbra or under an annular eclipse; near sunset sooner.

### Land at close zoom (illustrative below a texel)

Magnified, the day map is read with the same B-spline, mixed with up to 35 % of mip 1.5, which
dissolves the JPEG's 8-pixel blocks. From lod −1 to −2.5 the land gets value-noise grain (four
octaves on high and max, two below, each gone before it is finer than a pixel): invented detail, faint,
and never on water, on the smeared polar rows or in the luminance and water masks.

### Snow and sea ice (`js/geo/seasons.js`, `data/seasons.png`): a mean year, no weather and no trend

- **Data.** For every degree of the globe, how long more than half of it is white in the mean year: snow on the northern lands
  from NSIDC's EASE-Grid weekly snow cover (its mean months, 1971 to 1995, so a little more than today's), sea ice from the
  concentration in NOAA's OI SST V2 (mean of 1991 to 2020, above 45 %). `scripts/build-seasons.mjs` turns the twelve months into
  half the season's length and its middle, both in days.
- **Rule.** A place is white while that half length exceeds the days to, or since, the middle of its season: 28 January on the
  northern lands, some six weeks behind the shortest day; early March on the northern sea, mid September on the southern, for
  water cools and warms more slowly; each texel knows how far it is off that. The day is that of the tropical year, the same in 1500
  as in 2500. In the map alone: ice of 16 million km² in the north in March and 5 in September, 3 in the south in February and
  18 in September; 41 million km² of northern land in February.
- **Not in the record.** Nobody keeps one of the southern lands: the Andes south of 29° S and New Zealand's Alps are given a season
  by latitude along their crest. Lakes take the season of the land or the sea next to them.
- **Illustrative.** The edge below a degree: noise as seen from over the pole (so nothing is drawn out along a parallel), and on High
  and Max the relief, five days or so to a hundred metres. Snow in a forest is grey, for the crowns stand out of it; on tundra
  and steppe it is white. Ice is grey and loose at its edge, white and old further in. The day map was put together from summers and
  springs: where it is white between 53° N and the Pole and the season says bare, tundra or open sea take its place; ice sheets and
  high mountains stay as they are.

### Sculpted clouds (illustrative relief)

The one cloud map is read as a height field, h = density × 0.004 Earth radii (a heuristic that
treats thin cirrus as low cloud). Relief normals come from central differences on mip lod + 1
(every cloud tier; on Max the 8192 map, so the relief is finer). High and Max march 4 taps toward the
Sun and darken the deck where taller cloud stands above the rising sun ray, `exp(−1.6·Σ excess / H)`,
so a low Sun lays long shadows across lower decks. Reflectance follows a Beer-powder curve,
`(1 − e^−τ)(1 − ½e^−2τ)` with τ = 8 × density, so thin wisps read grey. A Henyey-Greenstein forward
lobe (g = 0.6), on thin cloud only and soft-capped at 3.5×, adds silver linings when the Sun is
behind the clouds near the limb. When magnified, value noise at 2 and 8 cells per texel (each
octave only once its cells span a few pixels) erodes the edges. At home distance a texel of the
4096 map is a few pixels, so this reads as texture in the terminator band, not an orbital-photo
landscape. The ground's cloud shadows use the unmodified density, so they stay registered.

### Aurora (`js/astro/geomag.js`; modelled oval, illustrative curtains)

- **Geomagnetic frame.** The centred dipole of IGRF-14: the boreal pole is at
  `(−g11, −h11, −g10)/B0` in Earth-fixed coordinates, with g10, g11, h11 interpolated linearly between
  the 5-year epochs 1900–2025 and extrapolated with the 2025–2030 secular variation (12.6, 10.0,
  −21.5 nT/yr). 2020: 80.6° N, 72.7° W; 2025: 80.8° N, 72.8° W. **Outside 1900–2030 the nearest end is
  held** (the 1900 or 2030 pole): the field is not modelled for the clock's 1000–3000 range, so far
  from the present the oval is drawn where it would be in 1900 or 2030. Magnetic local time is the
  angle about that axis from the Sun's direction (noon) plus 12 h.
- **Oval boundaries.** Starkov (1994), as tabulated by Sigernes et al. (2011, Table 1): in corrected
  geomagnetic colatitude, `θ = A0 + A1·cos 15°(t + α1) + A2·cos 15°(2t + α2) + A3·cos 15°(3t + α3)`
  over MLT t (h), each Ai and αi a cubic in log10|AL|, with `AL = 18 − 12.3·Kp + 27.2·Kp² − 2·Kp³`.
  The poleward and equatorward edges at MLT 0…23 h form the 48-float `snap.aurora.ovals`. Kp 3: the
  equatorward edge is at 64° near midnight and 73° near noon; Kp 7: 60° and 70°. The centred dipole
  stands in for corrected geomagnetic coordinates, which differ by a few degrees in places, and the
  same oval is mirrored into the south.
- **Activity is a setting, not data.** Settings → Aurora activity: quiet, typical, storm (Kp 1, 3,
  7). The app fetches no space-weather feed (offline-first; no external URLs), so the Settings hint
  and the Sky panel say "modelled … not a forecast". The Sky panel's line ("Under the aurora oval",
  "Aurora oval low in the north") and the sky view's picture ask the same question (`auroraSeen`): the Sun more than
  8° down, and the oval within 8° of latitude (≈ 900 km, where an aurora at 110 km is still above the
  horizon), or 13° in a storm, whose red tops stand at 300 km. Where the Moon, a town or the evening leaves nothing of it
  the line says that it is too faint, and under a deck that clouds hide it.
- **Drawn emission (illustrative).** Inside the band: three folded arcs that fade in and out along
  the oval, fine rays, a faint diffuse glow just equatorward, brightest before magnetic midnight and
  faint at the dayside cusp; green 557.7 nm, with red 630.0 nm toward the poleward edge, on the
  dayside and, in storms, low down. Their drift is a whole number of laps per 65 536 s of simulated
  time. Seen from above, the surface and cloud shaders add the column where the view ray crosses the
  110 km shell (so it sits at its altitude), brightened by the slant of the path up to 2.5×. On High
  and Max a shell marches the view ray through 90–300 km in altitude steps with vertical profiles
  that each integrate to that column (green from a sharp ~100 km edge with a ray-dependent upward
  tail, red around 235 km, a violet fringe at the bottom in storms), so curtains stand above the
  limb; it takes over from the face-on term as n·V falls from 0.45 to 0.15. Only on the night side
  (Sun more than about 2° below the point's horizon). Brightness is perceptual and stays under the
  bloom threshold except in the storm setting and at the limb.

### Aurora from the ground (`js/astro/aurora-ground.js`, `render/aurora-sky.js`)

- **Where: the same model.** The arcs are the globe's, by the same functions at the same moment, so what stands over a place is
  what the globe shows there. A ray from the eye climbs through 95 to 330 km over a round Earth. Checked over Edinburgh in a storm:
  an arc 545 km to the north must have its foot at 7.9° and its red at 21°; drawn, 7.6° and 21 to 26°.
- **Which way: physics.** The rays follow the field of the dipole (tan I = 2 tan λ): over Tromsø they lean 12° to the south and
  all run toward that point of the sky, the corona; in the south they lean north.
- **Heights and colours: physics, simplified.** Green (557.7 nm) from a sharp foot at 99 to 105 km, most of it within 15 km, a tail of 25
  to 95 km that the rays draw out; red (630.0 nm) round 245 km, only in storms bright enough for the eye, broad and without
  rays, because it takes two minutes to glow; a violet hem (N₂) under the strongest rays.
- **How bright: physics, then the eye.** 1 on the globe's scale is 10, 22 or 75 kR (quiet, typical, storm); a kilorayleigh is about
  one natural night sky (190 against 170 µcd/m²). To the sky that is there (night, Moon, town, twilight: §6) an aurora of A adds
  (R + A)^0.6 − R^0.6, as everywhere in the night view. So a quiet arc is as bright as the Milky Way, a full Moon leaves a typical one a
  half, a city a third, the evening nothing above −8°. Low over the horizon the air takes the violet and then the green.
- **On the land.** The mean of what stands in the sky lights land and snow, its colour deepened (a storm greens the snow plainly, as
  photographs show it; to the eye it is fainter). Water, wet streets and windows mirror the sky as drawn; clouds stand before it.
- **Form and motion: illustrative.** Each arc is one to three thin curtains (2 to 5 km) with folds of 110, 38 and 14 km, rays 1 to 4 km
  wide that run along it at 0.7, 2.2 or 5.5 km/s, and slow breathing. At Live 1× they keep to simulated time like the globe's; while the
  clock stands they live on at 0.7 of the real pace; run fast, they hurry with the logarithm of the rate, as far as an eye can follow.
  With reduced motion they stand still.

### Weather in the sky view (`js/geo/weather.js`, `render/weather.js`, `render/cloudscape.js`): real amounts, invented shapes

- **Data.** Hourly values from Open-Meteo: forecasts of national weather services to 15 days ahead, and the ERA5 reanalysis back
  to 1940; none outside that, and none is invented: without data the sky is clear and says so. Linear between hours. The
  temperature is moved to the ground's real height with 6.5 °C/km, and what falls with it: snow only below 3 °C, in a real frost
  no rain but freezing rain (`settle()`). A grid cell is 9 to 25 km wide, so a shower on one side of a town shows over all of it.
- **Clouds.** The cover of the low, middle and high layer, the wind, rain, snowfall, lying snow and visibility are data. The clouds'
  forms and places are not: noise, seeded by place and hour, its threshold fitted so that the drawn low cover matches the
  number (within about 5 points in tests). The base of heaps is the lifting condensation level, 125 m per degree between the air and its dew
  point (Magnus formula, from the humidity), between 0.45 and 3 km. Towers appear only for weather codes 80–86 and 95 and up, or heavy rain.
  They drift with the wind at 10 m, sped up for height by a rule of thumb. The sheets' opacities are made for the day; with the Sun
  below −6 to −12° what shines behind them passes three times as deep a cloud (T³), so no star comes through a low deck, hardly one
  through closed middle cloud, and the Milky Way not through a sky full of ice cloud, but bright planets do.
- **Rain.** Drops of 0.6 to 2 mm fall at 7.4 to 9.2 m/s (large drops' terminal speed; the lightest rain's real 3 to 4 m/s would look
  like snow), slanted by the wind, drawn at their own place in space and never averaged over frames. How many there are follows the
  rate. They are seen where they are lit: most of them hang about the lamps, bright toward the light (drops scatter forward).
- **Wet ground.** Two numbers from the hours' rain. The *film* (`wet`) is there within minutes of any rain and dries, by Penman's rate in
  that air and wind, in three or four hours; hardly at all while it rains. It darkens by porosity: paving to 0.42 of its dry albedo, asphalt 0.45, walls 0.58,
  metal and glaze hardly; and it smooths, so lamps, Moon and Sun leave long broken streaks (GGX). *Standing water* (`pool`) is what runs
  off a full film, or a downpour at once: light rain wets a street and floods nothing. Where the puddles lie (gutters, wheel tracks, sunken stones) is decoration.
- **On the ground.** Lying snow is the service's, unless that speaks for a glacier (over 3 m, or the same through mild days) or for ground
  more than 200 m higher or lower: there it is counted from the hours' snowfall and 4.5 mm of water melting a degree and day.
- **The days before.** Each request reaches ten days back, enough for wet streets (in the forecast's last days as far as yesterday, so that no day is missing between it and the count). Snow and ice are older: where it is cold a second request, once for a place
  and its winter, brings the daily extremes and what fell since midsummer (1 August, in the south 1 February), and they are counted day by day
  (`settle()`), a day's temperature being a sine between its extremes, fallen snow settled to 250 kg/m³. From midnight to midnight they go as those days
  say, in between with the hours, so nothing jumps where one request's days end. The same count at other heights gives the **snow line**, from where the
  mountains are white above a green valley: 1000 m up twice as much falls as in the valley and the days swing four tenths as far. Against the service's own depths round 22 mountain towns on 35
  days the line is some 410 m off on average, more round Kathmandu and Yerevan. Against its depth in eight snowy cities the count shows about seven tenths of the snow.
  Where the service has more than some 2.4 to 3 m it speaks for a glacier (its archive has 33 m there), and the counted snow is shown.
  When that request fails the winter is an estimate and the screen says so (`winterOf()` in `js/core/weather-taste.js`): the fortnight says how cold the
  place is, the latitude how the year swings, 1.5 mm fall a day. A cold spell makes that winter too hard, so by a guess the sea freezes only where even a very mild winter of the
  latitude freezes it: no ocean south of about 58°.
- **Visibility.** Fog and haze follow the service's number. The archive (everything more than about 80 days ago) has none: there still air of over
  95 % humidity under low cloud or a clear sky is *guessed* to be mist and fog. Against 80 days of the service's own numbers
  in seven cities it finds four foggy hours in ten, and of those it names seven in ten are foggy. In air of under about 50 % humidity poor sight is dust or smoke, and drawn so.
- **Frost.** Lakes and the sea freeze by days of frost, counted through the hours: a pond after some 12 °C days (the water has to cool first),
  the sea from 90 to 220 in the Baltic, the Gulf of St Lawrence, Vladivostok's bays, off Hokkaido's Okhotsk coast (where the ice drifts in) and in the shallow north of the Caspian, Liaodong Bay and Taganrog Bay, the ocean from 350 to 700, never where the Gulf Stream goes; the ice is 2.5 √(°C days) cm thick (Stefan) and lasts
  accordingly. Rivers count as lakes. White frost grows in clear, still nights of damp air below freezing and stays where the Sun has not been;
  puddles have a lid of ice below about −2 °C. In calm or thin ice cloud under about −5 °C the Sun has its 22° ring, and side suns at its
  own height, their distance after Bravais: 21.8° at the horizon, 28° with the Sun at 30°. That the ice is there is a guess.
  High cloud (cover above about a third, with little below it) shows a fainter one at any temperature on the ground, by night round
  the Moon. Middle cloud before the Moon has a corona: white, brown-red at its rim 2 to 3° out (one size of drops, assumed).
- **Thunderstorms** (`js/core/storm.js`, `render/storm.js`). *Data:* that there is one (codes 95 to 99, and nothing else), its rain, its wind, its hail
  (96 and 99). *Made up*, by the hour and the place, so that the same moment has the same storm: every single flash. The service knows no
  flashes, and these stand for none that was seen. *As in nature:* three to six flashes a minute, unevenly; one in four sends a
  bolt from the cloud's base (taken as 1 km) to the ground; two to five strokes within 0.2 to 0.6 s down one channel, whose branches only the first
  one lights; cells that come with the wind at some 40 km/h, pass at 1 to 4.5 km and go, so flashes are 1 to 12 km off; thunder
  after distance / 340 m/s, a crack near by, far off only its low tones; a channel that turns by about 15° at every scale. Hail falls for some six minutes while
  the cell is nearest. *Tamed:* real lightning is far brighter than any of this. By day a flash about doubles the picture's light (one stop on the land, two in the cloud), by night it shows the land as a dark dusk does;
  the glow in the cloud stays below half of white. No more than three times in any second does the light rise by a tenth of a flash after a
  fall, however many strokes there are and however time is stepped (WCAG 2.3.1 allows three; a new hour's storm waits until 1.9 s after the last flash). There are none with reduced motion, with "Leaves and water move" off, or while the clock runs faster than life.
- **Rainbow** (`shaders/bow.glsl.js`, `bowAt` in `render/weather.js`). Geometry: round the point opposite the Sun, the first bow from 40.6° (violet) to 42.4° (red, outside), the second from 50.4°
  (red, inside) to 53.5° at 0.4 of its strength, nothing between them (Alexander's band), within the first a little of every
  colour; each colour as wide as the Sun's half degree and the band of wavelengths it stands for. So its top is at 42° less the Sun's altitude, and from the street there is none under a higher Sun. Measured in the picture: red strongest at 42.0°, half of it at 42.5°,
  blue strongest at 40.9°; second bow 51.0° and 53.0°. *When:* it rains here, or there are showers (80 to 82, 95), and the Sun is not behind the drawn clouds. *How
  strong* is a matter of taste: about half the sky's own light in its red. Its light is the Sun's after the air has reddened it. It stands in the rain between the eye and
  what is behind: 63 % of it before something 350 m off, nothing to speak of before near walls. The curtains that wander through it are decoration. The Moon makes one too: faint and nearly white.
- **Snowfall.** Flakes of 3 to 6 mm in the cold, up to 20 mm round freezing, at 1 m/s; near the viewer about as many as there are in light snow,
  far fewer in heavy.
- **Water.** Its mean square slope is the sea's after Cox and Munk (0.003 + 0.00512 U); sheltered water, which no swell reaches and which mostly
  carries a film, is taken to have a fifth of that, less the smaller it is, and to be nearly a mirror until about 1.5 m/s. Ripples too fine to be drawn
  draw what stands behind the water out into columns, by twice their slope up and down. The Sun's and the Moon's path are as wide as the slope makes them.
  Whitecaps cover what Monahan counted (3.84·10⁻⁶ U^3.41). Ponds, canals, rivers and harbours, and every water on the low tier, stay level.
- **Sea and surf** (`js/geo/waves.js`, `surf.js`; medium tier up).
  - *Where.* Only where the usual waves within 400 m of the viewer, the mean swell and what a wind of 7 m/s raises, all its directions taken together, reach
    0.35 m (Chicago 0.5, Da Nang 0.6, Bondi 1.3; Venice, Bergen, Zurich, Hong Kong and Lake Kawaguchi 0.02 to 0.18). Anywhere else the ground, the houses,
    the plants and the water are as without a sea. In a basin beside an open shore (under 0.15 m) they are so too. A mole stops wind and
    waves; swell needs more than one gap of 22.5° to come in by. Whoever goes on by steps keeps what was found where he arrived for 250 m; then it is asked
    again, and a sea that is there stays while such waves come to any shore within 900 m.
  - *Data.* The shoreline, beaches, rocks, quays and piers (OpenStreetMap); past the map, land and sea by elevation and satellite colour; the wind. A shore the
    map says nothing of is sand where the satellite sees pale, warm ground less than 3 m high. Sand has the colour the satellite sees on it, the paler half's,
    held to an albedo of about 0.35; the sea the one it has 90 to 700 m out.
  - *Physics.* A wind of U m/s raises waves by how far it came over the water, measured in 16 directions for every 75 m and averaged over
    ±45°: H = 0.0016 √x · U²/g and T = 0.286 ∛x · U/g with x = gF/U² (JONSWAP), blowing for 12 hours at most; full grown they are
    0.0246 U² m high. 10 m/s over 100 km make 1.6 m and 6 s, over a harbour's 800 m 0.15 m; off a shore it blows away from there are none.
    Out at sea waves are 1.56 T² m long and run at 1.56 T m/s: three trains of swell and up to nine of the wind's, with these heights together.
    Off a beach the depth is taken as 0.10 m · d^⅔, d metres out (Dean's profile of fine sand). There a wave runs at √(g·depth), its own height counted in (3.9 m/s 60 m out,
    2.3 m/s at 10 m, 1.4 at the brink), so it turns to the shore, steepens, and breaks where the water is 1.3 times as deep as it is high: 1 m high 47 m out,
    2.5 m high 185 m. Single waves are 0.2 to 1.5 times the significant height, about every seventh a larger one. They run up the sand as far as
    Stockdon (2006) has it for a beach of 1 in 14: 1 m and 9 s about 11 m, in some twelve seconds up and back. What they leave is dark, mirrors the
    sky, and is dull again within some ten seconds; no snow lies as far as they run. Rocks and walls have no run-up, only foam about their foot; the
    ground there comes down to the water over a few metres (a cliff higher than 7 m stands to the line).
  - *Made up.* The swell, which no weather service here knows: 1 to 1.7 m by latitude, a third more or less from day to day, 8 to 12 s,
    much less in enclosed seas (`ENCLOSED`), from the open side, by preference where the westerlies or the trades send it. The slope of every beach,
    the depth off it, and so where exactly it breaks; reefs and sandbanks are unknown. Which wave is how high, the pattern of the foam. There is no
    tide: the sea stands at its mean level.
  - The waves run in real time, whatever the clock does (reduced motion: they stand), and an ice cover ends them.
- **Decoration.** An occasional contrail; the city's glow on clouds is the modelled one of §6a.

## 6c. The world map and two places (`js/geo/mapview.js`, `js/astro/parallax.js`)

### The world map (equirectangular, lit like the globe)

The map is the globe's own equirectangular texture laid flat: x = λ, y = φ (radians, one plane unit
each), longitude 0 in the middle. φ is the latitude of the point on the unit sphere, the one the
texture, the pin and the sub-points use (the pin sits at the geodetic latitude, §3). Every point is
lit from the sphere it came from: the Sun's altitude at a place is asin(n·s) with n the sphere's
normal and s the geocentric Sun, so the terminator and the twilight bands are geocentric and
unrefracted. The contour lines are where that altitude is −0.833° (sunrise and sunset: the upper
limb on the refracted horizon, gold), −6° (civil), −12° (nautical) and −18° (astronomical twilight,
fading blue); a place's own Sky now panel, which uses the topocentric, refracted Sun, agrees within
a fraction of a degree of altitude (a few kilometres to ~100 km across the map, most near the poles).
Sub-points are geocentric (§8). The Moon's shadow in an eclipse is the same umbra and penumbra as on
the globe. The rows within one sphere segment of each pole (1.4°–5.6° by tier) are not drawn.

### Two places and the Moon's parallax

Seen at the same instant from two places, a body's topocentric directions differ by its parallax.
`compareSight` measures the angle θ between the two `dirS` and the baseline B between the two pins
(a chord through the Earth, Earth radii × 6378.137 km), splits off B⊥, the part square to the mean
line of sight, and reports d = B⊥ / (2 sin(θ/2)): the distance at which the two sightlines meet,
the triangulation Lalande (Berlin) and Lacaille (the Cape of Good Hope) used in 1751–52. From Berlin
and Cape Town (B ≈ 8,700 km) the Moon is ~1.35° apart and d lands within 1 % of its topocentric
distance; the Sun moves by ~12″ and planets by under 2″, so their beams stay parallel on the globe.
The small error comes from the pins sitting on a sphere instead of WGS84 (§8) and from the baseline
not being exactly square to both lines.

---

## 7. Almanac, events and paths (worker)

- **Rise, transit, set.** These use `SearchRiseSet(±1)`, with the upper limb and standard
  refraction for the Sun and Moon, and `SearchHourAngle(0)`. When there is no rise or set, the
  status is *circumpolar* or *never*, decided from the altitudes at transit and anti-transit.
- **Twilight times.** `SearchAltitude(Sun, …, −6° / −12° / −18°)`.
- **Tonight.** The night in progress (or the coming one, if the Sun is up) is sampled every 10
  minutes over the noon-to-noon window centred on the Sun's anti-transit; only the dark part counts.
  - "Dark" means the Sun is below −6°, or below −12° for objects fainter than magnitude 4.
  - "Up" means altitude above 5°.
  - *Excellent* means higher than 30° in astronomical darkness.
  - A body is *not visible* when within 12° of the Sun (7° for the Moon and Venus, which are
    bright enough to be seen closer to it).
  - The equipment hint follows the magnitude.
  - The samples themselves come back as `series` (refracted altitudes per body, the Sun's
    unrefracted centre), which the Tonight chart and Sky now's sparklines draw.
- **Altitude series.** `altitudeSeries(body, …)` samples `Equator(of date, aberration)` →
  `Horizon` at evenly spaced instants: the Sun unrefracted for the time bar's sky colours, the Moon
  and the selected planet refracted for its bands (the Moon counts as up while its centre is above
  −0.27°, its upper limb on the refracted horizon). The bands' Moon brightness uses Meeus (48.4)'s
  low-precision phase angle (within 1.5 % of `Illumination`, test).
- **Events** for the next 12 months:
  - Moon quarters;
  - oppositions and conjunctions (`SearchRelativeLongitude` 180°/0°);
  - greatest elongations of Mercury and Venus;
  - lunar eclipses. A partial or total one is *visible here* when the Moon's centre is above the
    horizon at any time between U1 and U4 (sampled every 5 minutes, crossings bisected), so
    eclipses at moonrise and moonset count; a penumbral one is judged at mid-eclipse. Contacts
    P1, U1, U2, U3, U4 and P4 are the peak ∓ `sd_penum`, `sd_partial`, `sd_total`. `visibleMs`,
    where a jump lands, is mid-eclipse when the Moon is up then, else 15 minutes inside the visible
    part nearest it (after moonrise or before moonset), so a jump never lands on a Moon below
    the horizon;
  - global solar eclipses, with the point of greatest eclipse and the central duration there
    (`SearchLocalSolarEclipse` at that point);
  - local solar eclipses with the obscuration here and all of Astronomy Engine's local
    circumstances: C1–C4 and maximum, the central duration, and the Sun's altitude at each. The
    detail reads "Totality 13:01:49–13:08:14 (6 m 25 s), Sun 82° up. Partial phases 11:40–14:26."
    in the observer's zone (seconds truncated, like a clock). "Total" or "annular … visible here"
    needs the central phase itself above the horizon, by Astronomy Engine's refracted Sun-centre
    altitude plus 0.27° for the upper limb. Only part of it above gives "at sunrise" or "at
    sunset"; none of it gives a partial eclipse with the central phase below the horizon. The
    obscuration is quoted only when maximum itself is above the horizon ("Partial solar eclipse
    visible here at sunrise" otherwise), and `visibleMs` is then 10 minutes after sunrise (or
    before sunset), bisected on the upper limb;
  - equinoxes and solstices (`Seasons`).
- **Retrograde paths.** ±180 days of geocentric `GeoVector(…, true)` through S, one sample per
  day (the Moon: ±14 days at 2 h). The stationary points are the sign changes of dλ/dt in ecliptic
  longitude, refined by bisection to 10 minutes.

### Eclipses in the render

The true-scale Sun, Moon and Earth geometry gives eclipses without special cases.

- **Disc overlap.** `discVisible(rs, ro, d)` is the visible fraction of a disc of angular radius
  `rs` behind a disc of radius `ro` at separation `d`. It is computed from the circle–circle
  overlap area, `A = rs²·acos(…) + ro²·acos(…) − ½√(…)`, and returns `1 − A/(π rs²)`. It is
  mirrored exactly in GLSL and in `shadow.js`.
- **The Sun's size.** Every solar radius is `sunAngularRadius(d) = asin(R☉ / d)` with
  R☉ = 695 700 km (`js/astro/bodies.js`, Astronomy Engine's value), at the live distance: 943.5″
  at aphelion, 975.5″ at perihelion. The globe shaders used to take a constant 960″, which drew the
  umbra of 2027-08-02 about 19 % too narrow (104 km instead of 129 km half-width) and the antumbra
  of 2027-02-06 too wide.
- **Solar eclipse.** Each Earth fragment dims by the fraction of the solar disc hidden by the Moon
  as seen from that point. The umbra and penumbra appear in the right place. This uses the
  geocentric aberrated Sun and the geometric Moon, Astronomy Engine's eclipse geometry.
- **Lunar eclipse.** Each Moon fragment dims by Earth's disc as seen from the Moon, with a red
  "all the sunsets" term where the Sun is (nearly) hidden. That term is exposed for totality and
  scaled by `1 / (1 + lit / 0.015)` (`lit` = `eclipse.moonLitFraction`), so during the partial
  phases the sunlit cap stays grey-white and the umbra reads dark, as the eye sees it. The penumbra's light is shown to
  the power 0.4, and the last sliver exposed with the umbra: a dazzling rim beside a copper ball.
- **One geometry at the observer.** The obscuration at the observer, the discs drawn in sky view,
  the beads and the Sky panel all use the same two discs:
  - the Sun's and the Moon's `dirS` (WGS84 topocentric; their separation is the apparent one, §4);
  - the radii `asin(R / d)` at the topocentric distances.

  In sky view the Moon mesh sits at `eye + dirS☾ · distER☾`, so from the eye it has exactly that
  direction and size. Orbit view keeps the geocentric `moonPosS`, and the transitions blend the
  two, which differ by ≤ 0.01 Earth radii. Second and third contact then fall within 0.1 s of
  `AE.SearchLocalSolarEclipse` (2026-08-12 at Burgos and Reykjavik, 2027-08-02 at Luxor, 2028-07-22
  at Sydney, and the annular 2027-02-06 at Accra; tested). The frame snapshot is refreshed every
  0.5 s of simulated time, which bounds the visible lag. Before, the drawn discs reached totality
  35 s late at Luxor, the sky darkened 17.5 s early, and the panel could read "Partial solar
  eclipse, 100.0 % of the Sun covered". The panel now says *Total* exactly while the obscuration
  is 1.
- **Sky view in a solar eclipse.** With `L = (1 − obscuration)^1.4` of the light left and totality's own 10⁻⁵ of daylight, everything
  shown falls as `(L + 10⁻⁵)^0.17`: to 0.4 two minutes before second contact at Luxor, 0.25 at half a minute, 0.14 in totality, never
  brighter again on the way. The look goes over to totality's (its sky, ring and exposure) by `1 / (1 + L / 10⁻⁵)`, in the last
  quarter of a minute (`eclipseDayGain`, `totalityShare`). The Sun's glare holds, for its face is as bright as ever however little
  is left, as `L / (L + 2·10⁻⁴)`, until the diamond ring's starburst takes over.
  In totality (obscuration exactly 1) the photosphere is not drawn at all. Otherwise the disc's
  1 px anti-aliased rim, and its 3 px minimum size in a wide view, left a ring of sunlight around
  the Moon. The stars follow §6. Totality has its own subsection below.

- **Flags.** The snapshot flags `eclipse.solar` and `eclipse.lunar` when the geocentric Sun–Moon
  separation is under 1.6°, or the Moon–antisun separation is under 1.65°.
- **Eclipse magnitudes.** `AE.Illumination` ignores shadows, so the snapshot dims the magnitudes
  itself, in both detail levels:
  - **Sun.** It adds `−2.5·log10(max(1 − obscuration, 1e-6))`, using the obscuration at the
    observer. Totality therefore floors at +15 mag (about −11.7, roughly the corona).
  - **Moon.** `lunarEclipseLight` (`shadow.js`) averages, over 72 quadrature points on the lunar
    disc, the fraction of the Sun that each point sees past the Earth's shadow disc. The shadow
    disc is the mean radius plus 88 km, Astronomy Engine's value, which enlarges the umbra by about
    2 %. The hidden part keeps refracted light: 10⁻⁴ of full at the umbra's edge, falling to 10⁻⁵
    on the axis. `eclipse.moonLitFraction` is the direct-sunlight part.
  - **Results.** Totality reads about −2 to −1 (2026-03-03: −1.7; the central eclipse of
    2029-06-26: −0.9), which is Danjon-typical. Deep
    penumbral phases dim by 0.5–0.7 mag, and penumbral eclipses by up to about 0.6 mag.
  - **Accuracy.** The quadrature is within 0.03 mag of a brute-force grid. The real umbra's
    brightness varies with the atmosphere by a few magnitudes (Danjon L 0–4), and the model
    ignores solar limb darkening.
- **Jumping to an eclipse.** In globe view the camera flies over the event's point of greatest
  eclipse (from Astronomy Engine), or, when there is none (a partial eclipse), over the point where
  the shadow axis meets the Earth: `P = m − t·ŝ` with `|P| = 1`, solved for the nearer root
  (`shadowPoint` in `js/astro/eclipse-path.js`, re-exported by `js/app/actions.js`). For
  2027-02-06 15:59:33 UTC the axis gives 31.1° S, 48.5° W, within 30 km of the published point of
  greatest eclipse (31.3° S, 48.5° W; tested in `test/app.actions.test.mjs`). In sky view a local
  total or annular eclipse lands 20 s before C2 (C3 when only C3 is above the horizon), playing at
  1×, at a 5° field aimed at the Sun's place half-way to C3, so the Sun's drift (≈ 0.25°/min)
  keeps it in the field through totality; a partial lands on `visibleMs` at 10°.
- **Path of a central eclipse** (`eclipsePath`, `js/astro/eclipse-path.js`, the astro worker's
  `eclipsePath` op). Astronomy Engine's own shadow model, so it agrees with its local
  circumstances:
  - The axis runs from the geocentric aberrated Sun through the geometric Moon. Both are taken to
    the Earth-fixed frame of date with `E(t)ᵀ` (§2, Earth orientation), and the axis is intersected with AE's
    ellipsoid (a = 6378.1366 km, b/a = 0.996647) by dilating z, nearer root. Geodetic latitude
    is `atan(z / ((b/a)²·ρ))`.
  - The umbra's radius at axial distance τ from the Moon is `k(τ) = R☾ − τ·(R☉ − R☾)/|S→M|`
    (R☾ = 1737.4 km, AE's mean radius; R☉ = 695 700 km). A negative k is the antumbra (annular);
    a sign change along the path makes it hybrid.
  - Each limit is where an edge ray of the cone meets the ellipsoid. The ray is the cone's
    generator in the plane of the axis and ê: it leaves the Moon's limb at ±R☾·ê and closes on
    the axis at the cone's half-angle, so it is exactly |k(τ)| from the axis at every τ. ê is
    square to the axis and to the shadow's motion over the ground (the centre point ±5 s,
    projected square to the axis), the envelope condition of the moving footprint.
  - The ends, where the axis first and last touches the Earth, are bisected to 20 ms. Rows are a
    minute apart and split wherever consecutive points are more than 120 km apart, which happens
    near the ends, where the ground speed diverges. There the footprint stretches along the horizon
    and a limit ray that misses the Earth is clamped to the limb, so the limits fan out into the
    sunrise and sunset curves.
  - Results against NASA's *Five Millennium Canon*: 2027-08-02 greatest 25.49° N 33.19° E (NASA
    25.50° N 33.18° E), width 261 km (258); 2026-08-12 65.22° N 25.25° W, 299 km (294);
    2027-02-06 annular 31.29° S 48.47° W, 278 km (282); 2023-04-20 hybrid, 52 km (49). The
    widths run about 1.5 % from NASA's, which shrinks the Moon's radius for the umbral limits
    (k = 0.272281); the duration at greatest eclipse and for cities is AE's
    `SearchLocalSolarEclipse` C2–C3, the event card's number (Luxor 384.7 s).
  - `citiesInPath` screens the offline cities by cross-track distance against the local
    half-width plus 25 km, then confirms the largest with `SearchLocalSolarEclipse` (≈ 1.4 ms
    each, at most 4n + 8): a city counts when its central phase has the Sun's upper limb up at
    C2 or C3. Aswan, 99.8 % covered, is just outside on 2027-08-02; Luxor and Qena are inside.
- **The path on the globe** (`render/eclipse-path.js`, from `ribbonMesh`). The samples go on the
  globe's sphere at their geodetic latitude, like the pin and the texture (≤ 21 km off the
  ellipsoid, a tenth of the band). Each row gets 9 vertices across the band, slerped from the
  centre point to each limit on the sphere, so the fanned ends (limits thousands of km apart) stay
  on it; the ribbon floats at r = 1.007, just over the cloud shell (≈ 45 km; at the chase's oblique
  view that is ≲ 55 km of parallax). The live marker sits at `pathFrameLocal(path, t)`, the same
  unit-vector interpolation as `pathAt`, with a ring at 1.25 × the shadow's radius on the centre
  line and a chevron along the motion (the centre line ±60 s). The ribbon leaves a soft hole 0.9–2.2
  shadow radii around it, so the umbra reads as the shader's own dark spot: the shader's umbra is
  where the snapshot's axis meets the sphere (`shadowPoint`), within ~20 km of the marker.
- **Getting out of the umbra's way.** `umbraNear(snap, near, far)` is 1 while the snapshot's axis
  meets the sphere within `near` of the observer's zenith direction, easing to 0 at `far`: the pin
  (0.28 → 0.42 rad) keeps only its disc's rim and cardinal ticks and shrinks; the beams (0.035 →
  0.07 rad) leave a hole of 0.03 Earth radii around their roots on screen. At the default zoom the
  umbra of 2027-08-02 is ~9 px in radius, which the pin head and seven converging beams used to
  cover.
- **The shadow chase** samples nothing new: the camera target is `pathFrameLocal` at the frame
  snapshot's instant (refreshed every frame while the clock runs faster than real time), and the
  clock covers the path (3 h 23 min on 2027-08-02) in 40 s (~300×), easing quadratically into and out of greatest
  eclipse (`clock.setRange({ease})`).

### Totality from the ground (`js/astro/totality.js`, `render/bodies.js`, `render/totality.js`)

Everything is placed by the snapshot's Sun–Moon `dirS` pair, the discs that give the obscuration
and AE's contacts to 0.1 s; the shapes are illustrative.

- **The last crescent.** Once it is under ~1.6 px wide, the Sun shader stops drawing the disc's
  anti-aliased rim (which lit ±45° of limb at FOV 5°) and draws the sliver as a one-pixel ring just
  outside the limb, carrying its true width `w(θ) = ρ☉ − (b + √(b² − σ² + ρ☾²))`, `b = ê(θ)·δ`
  (δ the Moon's offset on screen, σ = |δ|): flux-conserving, correctly long.
- **Display adaptation.** The eye, adapted to the darkening sky, sees the last crescent and the
  beads dazzle: with `L = (1 − obscuration)^1.4` the photosphere is drawn ×`(L/0.02)^−0.6`
  (1 until 2 % of the light is left, capped at 40), so the crescent totals ∝ `L^0.4` like the
  daylight (`photosphereAdapt`).
- **Baily's beads and the diamond ring.** `bailysBeads` samples the limb ±60° around the contact
  point every 0.25°, against a fixed 720-entry lunar limb profile (harmonics plus 46 seeded
  mountains and valleys, ±2.2″, counted from the Moon's IAU north pole). A bead is a run where the
  profile opens the limb beyond the smooth-limb crescent; its flux uses linear limb darkening.
  At Luxor the smooth-limb gap closes at 0.39″/s; beads exist from about 20 s before second
  contact to 5 s after it (and mirror at third), the brightest carrying ~10⁻⁵ of the Sun one
  second after C2. Up to eight are drawn as HDR point sprites (`render/totality.js`), as the
  larger of their share of the adapted photosphere and a zoom-independent point-source floor;
  bloom and the lens flare's starburst (moved to the brightest bead, at most 45 %) make the
  diamond ring, and the low tier gets six analytic rays. The profile is not LOLA/Watts data and
  ignores libration: bead count and timing are typical, not predicted.
- **Corona** (`DISC_FRAG`, `SUN_ECLIPSE`). Baumbach's K+F law
  `I(ρ) = 0.0532ρ^−2.5 + 1.425ρ^−7 + 2.565ρ^−17` (10⁻⁶ of the mean disc), shown as `1.05·I^0.743`
  so the 1250:1 range from ρ 1.05 to 4 fits a display. Ludendorff flattening stretches the
  isophotes along the solar equator, ε from 0.04 at maximum to 0.30 at minimum on an idealised
  11-year cycle phased to cycle 25 (2027-08-02: ε ≈ 0.17). Four helmet streamers at seeded
  latitudes (narrower near solar minimum), polar plumes and fibrous noise in (θ, log ρ) are seeded
  by the UTC date, oriented by the Sun's IAU rotation pole (`AE.RotationAxis('Sun')` →
  `snap.sunPoleS`) projected on screen. It fades in as `1 / (1 + √(L / 2·10⁻⁵))`, faint with 1 % of
  the Sun left and full at second contact (`coronaVisibility`). A stylised minimum size, like the
  planet glyphs': the outer corona is stretched about the limb until its ρ = 3 isophote is at
  least 30 CSS px from the centre (at FOV 70° the true one is ~9 px); the inner corona stays on
  the limb.
- **Chromosphere and prominences.** A pink H-alpha rim at least 2.5 px tall flashes on the
  contact limb from 3″ before second contact and fades over ~20 s (`chromosphereFlash`); four
  seeded prominences, one 0.14–0.20 R☉ (it clears this eclipse's 0.07 R☉ lunar overhang), the
  rest 0.04–0.08 R☉. The Moon's depth pass hides whatever lies behind its disc, so both show only
  where its limb really uncovers them. Invented, not a prediction.
- **360° horizon.** In totality the dome is indigo at the zenith and a yellow-orange band shading
  to rose glows all round the horizon: sunlight scattered from outside the umbra. Its azimuthal
  shape comes from the umbra's edge distance: walking `t` km along azimuth `az` shifts the Moon's
  apparent centre by `−t·g⊥/D`, the edge is where `|δ − t·g⊥/D| = ρ☾ − ρ☉`, and the glow per
  azimuth is `exp(−t / 100 km)`, fitted by its mean and two harmonics (`umbraHorizonGlow`). With
  a high Sun it is brightest toward the nearest edge; with a low one the stretched shadow darkens
  the Sun's azimuth. The ground catches a little of the light.

## 7a. Finding it in the real sky (`js/astro/sky-guide.js`, `render/ruler.js`, `camera/aim.js`)

- **Angles you can measure by hand.** Held at arm's length a fist covers about 10° and a finger
  about 1°; three fingers are about 5° (`handSpan`: fingers below 3.5°, 'half a fist' to 7.5°,
  then fists rounded to halves). Hands and arms vary by ±20 %, so the wording is always 'about'.
- **'Find it'.** Which way to face is the apparent azimuth in 16 compass points; how far up is the
  apparent (refracted) altitude in hands. The neighbour is the nearest signpost within 40° and at
  least 3° up: the Moon and the planets brighter than the Sun's-altitude limit (mag 2 below −8°,
  0 in twilight, −3.5 by day), and below −8° of Sun 24 bright stars (J2000 RA/Dec to ~0.01°,
  proper motion ignored, placed with the snapshot's observer ENU, which already carries
  precession, so no precession error), never the Sun. A neighbour more than 1.5 mag fainter than
  the target is used only when nothing comparable is near (Jupiter is no easier to find from
  Regulus). The offset is the target's direction projected on the neighbour's upright frame:
  right is the horizontal direction 90° clockwise of its azimuth, up is toward the zenith, and the
  direction words come from the 45° sector of `atan2(up, right)`, the count from the true
  separation.
- **When not to look** (`js/astro/visibility.js` `seeNow`, the one rule behind 'Find it', Up now's
  words, the first tip and the opening Sky look). Within 15° of the Sun nothing is pointed at, nor
  used as a neighbour, while the Sun is up, in civil dawn (it is about to rise: down to −6°) and at
  dusk until it is 3° down (past the dip of a 5 km mountain); an unknown Sun or separation counts as
  near. Beyond that, 7° (Moon, Venus) or 12° is the glare limit in twilight, as for tonight's verdicts.
  In daylight only the Moon and bodies of mag ≤ −3.7 show, from 20° (hard to see; the Moon is easy
  from 40°). Else a body is easy when its magnitude plus the haze at its altitude (0.2 mag per
  airmass above the zenith's) is 0.5 brighter than the eye's limit: −3.5 at sunset, 1.5 with the
  Sun at −6°, 5 at −12°, 6.5 at −18° (interpolated, illustrative), never fainter than the night
  sky's own `limitMag`, and `eclipseStarLimitMag` in a solar eclipse. Otherwise it needs
  binoculars (Uranus, fainter than 5.5) or a telescope (Neptune, fainter than 9).
- **The ruler** measures between the drawn, refraction-lifted places, the angle a hand held up to
  the real sky would span; it differs from the astrometric separation by at most ~0.5° near the
  horizon. Ends on bodies follow their topocentric direction; ends on stars or empty sky are
  fixed in the J2000 scene frame, so they turn with the sky.
- **Pointing the phone.** W3C DeviceOrientation: R = Rz(α)·Rx(β)·Ry(γ) takes device axes to
  east-north-up; the rear camera looks along the device's −z, the screen's up is the device axis at
  `screen.orientation.angle`. Android's `deviceorientationabsolute` gives α from magnetic north;
  iOS gives a relative α and `webkitCompassHeading`, which is taken as the camera's heading while
  the phone is within 40° of upright and turned into a smoothed correction. Magnetic declination
  (up to ~20°), nearby metal and sensor error put the compass 5–15° out: 'Align' adds the
  azimuth that puts a centred body (or bright star) at its true azimuth. Altitude comes from
  gravity and is good to a degree or two.

## 7b. More events, meteor showers, the year planner and the Sun's paths (Phase 6)

**From here** (`js/astro/event-sight.js`): an event's instant is the same for everybody, the moment to look is not.
For each event the Sun and its bodies get their RA/Dec of date at a few nodes (the Moon every 2 h), their altitudes follow
from the sidereal clock every 10 minutes, 13 h either side, and one moment is chosen: 15° up in a dark enough sky if there is
one (the Sun below −6°, −12° for what is fainter than magnitude 4), else 5° up, else in bright twilight (−3°, magnitude 0.5
and brighter), else, for the Moon and Venus 20° or more from the Sun, by day. The nearest such moment to the event for the
Moon and for two planets together, the highest of the night for a planet alone. It is then computed in full (`AE.Horizon`,
refracted). Inside the glare limits (§7a) nothing is offered, nor for a New Moon. Checked for a year of events at Hanoi and
Tromsø: every place given agrees with the full snapshot to 0.3°. Two years of events cost 3 ms more in the worker.

**More events** (`js/astro/events.js`, all in the worker, ≈ 7 ms more for 730 days once warm;
transits and apsides are cached across calls):

- **Moon–star occultations.** Aldebaran, Regulus, Spica, Antares and the Pleiades (Alcyone) as
  fixed J2000 unit vectors (Hipparcos via SIMBAD; proper motion, ≤ 0.2″/yr, and the stars' 20″ of
  annual aberration are ignored). The topocentric astrometric Moon (`Equator(ofdate=false,
  aberration=false)`, consistent with J2000 star places) is tabulated every 6 h; each monthly pass
  is minimised on a Catmull–Rom interpolation of that table (≈ 0.02°, the diurnal parallax being
  the fastest term), and only passes within 0.15° of the limit, with the Moon up and the Sun down,
  are refined against AE. Listed: occultations (separation < the Moon's semi-diameter; for the
  Pleiades < 0.75°) and passes closer than 0.5° (1° for the cluster), with the Moon ≥ 3° up and the
  Sun ≤ −3° here. Checked against a brute-force 20-minute scan at eight sites (55 of 56 found; the
  miss sits on the 3° gate).
- **Venus at greatest brilliancy**: `AE.SearchPeakMagnitude` (2026-11-27 01:47 UT, mag −4.87).
- **Transits** of Mercury and Venus: `AE.SearchTransit`, with the Sun's upper limb up at the start,
  greatest transit and end deciding what is seen here (2032-11-13: 06:41–11:07 UT, greatest 08:54
  UT, as NASA lists it).
- **The Moon's distance**: per calendar year, `AE.SearchLunarApsis` gives the closest perigee and
  the farthest apogee; every perigee within 24 h of full Moon (the phase angle 180° ± 12.2°) is a
  "perigee full Moon". The quarter's own "a supermoon" note (full Moon closer than 361,900 km) stays.
  Sizes are against the mean 384,400 km (larger ∝ 1/d, brighter ∝ 1/d²).
- **Saturn's ring-plane crossings**: the sign of `Illumination('Saturn').ring_tilt`, sampled every
  10 days and bisected to seconds; crossings closer than 400 days are one edge-on season, listed
  once (2038-10-15, 2039-04-01, 2039-07-09).
- **Mars at opposition** says "perihelic" below 1.42 AU from the Sun and "aphelic" above 1.6 AU.

**Meteor showers** (`js/astro/meteors.js`). The thirteen annual showers of the IMO calendar's
working list, each with the solar longitude of maximum λ☉ (J2000.0), its activity window, radiant
and drift, V∞, population index r and ZHR. Streams are fixed to the stars, so the peak in the equinox
of date is at λ☉ + p_A, with the IAU 2006 general precession p_A = 5028.796″T + 1.105″T²; the
instant is `AE.SearchSunLongitude` of that. This reproduces the IMO's published maxima (Geminids
2023-12-14 19h and 2024-12-14 01h UT, Perseids 2024-08-12 13–16h, Quadrantids 2025-01-03 15h) and
puts the Perseids of 1066 at λ_date ≈ 127°, late July. History: `validFrom` keeps the Geminids
(first seen ~1862), Quadrantids (~1835), Ursids (~1900) and Draconids (1926) out of earlier years;
the Quadrantids are cut off after 2400 (their stream is being moved off Earth's path; the year is
illustrative). Outbursts and storms are not modelled. Activity is ZHR(λ) = ZHRmax·10^(−B|λ − λmax|)
inside the window (Jenniskens 1994 slopes where given, broad illustrative ones otherwise, e.g. the
Geminids' B+ 0.39 / B− 0.81). The expected rate is the IMO's ZHR definition turned around:
HR = ZHR·sin h·r^(lm − 6.5), with lm from the zenith sky's brightness (`skyglow.js`: airglow,
moonlight by KS91, the site's light pollution) plus twilight, capped at 6.5. The Events entry
samples the night around the peak hourly (geometric altitudes from RA/Dec of date and the sidereal
clock; hours with the Sun above −6° skipped, twilight below that left to lm) and quotes the best
hour: "about N meteors an hour from a dark site, M under this sky". When no hour qualifies it says
why: the radiant stays low while it is dark, or (polar summer) the sky never gets dark. These
are expectations for one observer under a clear sky; rounded, and labelled illustrative.

**The meteors drawn in sky view** are illustrative (`render/meteors.js`). Simulated time is cut into
10 s buckets; each bucket's count per source is a Poisson draw with the source's rate (×1.6 for the
paths the horizon cut removes), and each meteor's start (3–100° from the radiant, uniform over the
sphere), length (∝ sin ψ, foreshortened near the radiant), duration (0.3–0.8 s, slower meteors
longer) and magnitude (P(m) ∝ r^m) are hashes of (bucket, source, index). Meteors move along great
circles away from their radiant. Live, they play for wall-clock time with launches capped at 2.5 a
second. A stopped clock is an instant, and at an instant there is no meteor in the sky, so none is drawn;
but on a shower's night (`pictured`: a ZHR of 10 or more, or half the maximum of a shower that reaches 10,
and at least 3 an hour here) and in a long exposure the last hour's meteors come up in one star-aligned
picture, and the radiant's label and a notice say so. The sporadic background is 8 an hour under a
perfect sky, with random radiants.

**The year planner** (`js/astro/planner.js`). 365 nights from the first of the month, sampled every
20 minutes from 15:00 to 09:00 local standard time. One RA/Dec of date per body per night
(`GeoVector` rotated by `Rotation_EQJ_EQD`, refreshed monthly), the Moon at three nodes a night;
altitudes from sin h = sin φ sin δ + cos φ cos δ cos H with the sidereal clock running. No refraction,
no parallax: within ~1° of `AE.Horizon` for the planets and the Sun, ~2.5° for the Moon. Visible
means ≥ 10° up, the Sun below −6° (−12° for planets fainter than mag 4, as `tonight`) and ≥ 12° from
the Sun. Magnitudes from `AE.Illumination` every third night.

**The Sun's paths** (`js/astro/sunpath.js`). Apparent (refracted) alt/az every 10 minutes over today
(from the zone's midnight) and over this year's solstices and March equinox (from local mean
midnight), the noon analemma at local mean noon (UT 12h − λ/15) each day, and the subsolar point
(δ☉, RA☉ − GAST) at the current UT time of day each day. Sampling at a fixed UT is the same as at a
fixed standard-time reading anywhere, so no zone or DST logic enters. Checked against Paris: noon
altitudes 64.6° and 17.7° at the solstices, sunrise azimuths 52° and 126° (where the geometric
altitude crosses −0.833°, as AE.SearchRiseSet does; the apparent one would count refraction twice); the subsolar 8 spans
±23.44° and −4.1° … +3.6° of longitude at 12:00 UT (the equation of time).

## 7c. Standing on Mars (`js/astro/host-mars.js`, `host-common.js`, `mars-clock.js`; phase 1, the sky view)

Directions, the local frame, magnitudes and sizes are one function for the ground of every body with an
IAU rotation (`host-common.js computeGroundSnapshot`); Mars adds its clock, its moons and its sites.

**Directions.** For each of the nine slots (slot 4 is the Earth) the Mars-centred vector is
`AE.BackdatePosition(t, 'Mars', target, true)`: light time and aberration corrected, the Moon
included. The site's own position on a sphere of Mars's mean radius (3389.5 km, IAU 2015) is taken
off, which moves the Earth by up to 13″ and Phobos by up to ~20°. The stars, the constellations and the
Milky Way are the same J2000 sky (the parallax between Earth and Mars is far below a milliarcsecond
except for a handful of stars, ~1″ for α Centauri). There is no refraction on Mars (~0.01° at the
horizon), and none is drawn (`worldTraits(host).refracts`).

**The local frame.** `AE.RotationAxis('Mars', t)` (IAU WGCCRE 2015: pole RA/Dec and the prime
meridian W through Airy-0) → `frames.iauBodyMatrix`; up, north and east at a planetocentric latitude
and east longitude on the sphere; alt/az from `frames.dirToAltAz`. Planetocentric and planetographic
latitude differ by up to 0.34° (Mars's flattening, 1/170); the site is taken as planetocentric.

**Magnitudes and phases** come from the Mars-centred geometry with astronomy-engine's own phase laws
(Mercury, Venus, Jupiter, Uranus, Neptune; Saturn with its ring tilt as seen from Mars; the Moon's
Allen-style law), and the Earth from Mallama & Hilton (2018): V = −3.99 − 1.060·10⁻³α + 2.054·10⁻⁴α².
The Earth peaks near −2.5 as an evening or morning star, at most ~47° from the Sun; the Moon within
0.3° of it at +1 … +4. The Sun is 19–23′ across, two thirds of its size from Earth (1/r).

**The Mars clock** follows Allison & McEwen (2000) as implemented by NASA GISS's Mars24: the mean
anomaly, the fictitious mean Sun and seven planetary perturbers give Ls; the equation of time
(EOT, C-1), MSD = (JD_TT − 2451549.5)/1.0274912517 + 44796.0 − 0.0009626, MTC = 24·frac(MSD),
LMST = MTC + λE/15, LTST = LMST + EOT/15, the planetographic solar declination
asin(0.42565 sin Ls) + 0.25° sin Ls and the heliocentric distance. TT comes from astronomy-engine's ΔT,
so the clock agrees with Mars24's worked example A (2000-01-06) to 0.35 s (Mars24 uses the leap
second table). Mission sols are counted from 0 at the landing sol, changing at the landing site's
local mean midnight (Mars 2020 from 2021-02-18 20:44 UTC SCET, MSL 2012-08-06 05:04, InSight
2018-11-26 19:45); other sites show the local MSD. The clock and the IAU frame agree: at local true
solar noon the Sun's azimuth is within 0.7° of the meridian (test), and the clock-only solar altitude
(used by the time bar's strip) is within 0.3° of the full geometry.

**Phobos and Deimos** come from JPL SSD's mean elements in their Laplace planes (epoch 2000 Jan 1.5
TDB, MAR099, Brozović, Jacobson & Park 2025: a, e, i, node, ω, M, the Laplace poles), with the
mean-longitude rates of Jacobson (2010) (1128.8445850 and 285.1618970 °/day: the sidereal periods
7 h 39.2 min and 30.3 h) and Phobos's apsidal and nodal periods of 1.1316 and 2.2617 yr. JPL's table
prints those as 1.1 and 2.3 yr; with the rounded values Phobos's track misses the Sun by 1.3° at
Perseverance's sol-397 transit (2022-04-02, 08:20:37 LMST), with these it crosses the disc (0.12°
from the centre) 2–3 minutes late. Phobos's tidal acceleration (ṅ = 1.270·10⁻³ °/yr², Jacobson 2010)
adds ½ṅT². Each moon is placed topocentrically, lit by the Sun with a lunar-like phase law from its
absolute magnitude (Phobos 11.8, Deimos 12.89), and goes dark in Mars's cylindrical shadow. Mean
elements ignore the short-period terms: positions are good to about a degree over decades (the
cards say so). Phobos orbits faster than Mars turns, so it rises in the west (tested: every rise
over three sols is at azimuth 180–360°) and crosses the sky in ~4.5 h, twice a sol.

**What is illustrative.** The sky's colour (`shaders/mars.glsl.js`): a butterscotch dust sky
brightening toward the horizon and the Sun, a narrow blue forward-scattering lobe around a low Sun,
and a long blue-then-brown twilight, tuned by eye to rover images, not a radiative-transfer model.
The dust extinction of the Sun and planets (0.20–0.23 mag per airmass, nearly grey) is chosen so the
setting Sun stays a disc as in rover sunsets. The ground is §7d's. The light-time beam is a guide, not a ray.

## 7d. The grounds and skies of the other worlds (`js/astro/world-air.js`, `js/astro/world-site.js`, `js/geo/world-land.js`)

One stands on the Moon, Mercury, Venus and Mars, and hangs over the cloud tops of the giants where the pressure is 1 bar. Directions,
sizes and magnitudes are those of `astro/host-common.js`, as on Mars. What follows is what one stands on and in.

**Where.** `siteForEarth(id, t)` picks a place from which the Earth is up at that moment: 22° high by day on the Moon, in the dusk
where there is air. From the giants the Earth never leaves the Sun's neighbourhood, so it gets the larger part (0.62) of what
there is between the two and the Sun, just set, the rest. Both limbs are searched, down to 0.03°. Saturn is looked at from 27° off
its equator on the sunlit side, where the rings stand open; on Mars a landing site is taken if it is evening there. For a few days
about its conjunctions the Earth is lost in the Sun from everywhere.

**The air** is a few layers that thin out as exp(−z/H): gas, which scatters after Rayleigh, hazes (two Henyey–Greenstein lobes) and
methane, which only absorbs. The vertical optical depths, in red, green and blue (680, 550, 440 nm):

| World | Where one is | Gas: H, τ | Haze: H, τ | Methane τ | Known, and guessed |
|---|---|---|---|---|---|
| Venus | 92 bar, 735 K, CO₂ | 15.9 km; 6.7, 15.6, 38 | clouds above, τ 25–35 | – | Measured. The gas alone scatters once a kilometre in the green: the ground fades within a few. |
| Mars | 6.1 mbar, 210 K, CO₂ | 11.1 km; ≤ 0.005 | 11 km; 0.5, 0.5, 0.48 | – | Dust as the rovers measured it in clear seasons. The dome is still §7c's, tuned by eye. |
| Jupiter | 1 bar, 165 K | 24 km; 0.035, 0.082, 0.20 | 14 km; 0.11, 0.125, 0.155 | 0.0085, 0.002, 0 | Gas: Galileo probe. Haze: a guess, between the clear hot spots and the zones. |
| Saturn | 1 bar, 134 K | 50 km; 0.09, 0.21, 0.51 | 38 km; 0.27, 0.31, 0.42 (blue absorbed) | (in the haze) | Gas: Voyager. The real haze is thicker; thinned so that the rings are seen. |
| Uranus | 1 bar, 76 K | 27 km; 0.08, 0.19, 0.46 | 22 km; 0.16, 0.17, 0.18 | 0.26, 0.10, 0.006 | Gas and methane: Voyager and spectra, put into three numbers. Haze: a guess. |
| Neptune | 1 bar, 72 K | 20 km; 0.06, 0.15, 0.37 | 16 km; 0.06 | 0.42, 0.17, 0.008 | The same. |

The gas' column is P/(m·g), its scale height RT/(μg), its depth the column times H₂'s (or CO₂'s) Rayleigh cross section. That the air *above* the
giants' clouds is as clear as this is the largest guess: no camera has ever been there, and haze varies tenfold with latitude.

Light is scattered once, exactly, along the look (`skyAt`; slant paths by Chapman's function through erfcx, within 2 % of the path
added up, past the horizon too), and again as a fit: from above, where the Sun still shines when it has set below, and in the low air from the mean of
the whole sky, or the horizon at dusk would be black. Jupiter's trace of methane takes some red out on a twilight's long way, as ozone does on the Earth:
its dusk turns blue overhead. Exposure follows the sky's light to the power of 0.87 (`exposureAt`), so dusk stays darker than day.
Extinction for the stars, the planets, the Sun and the Earth is the same table, 1.086 τ magnitudes an airmass (`extinctionOf`,
held to `astro/bodies.js` by a test).

**The rings** of Saturn and Uranus are the plane through the planet's middle seen from the observer's own place on the spheroid, with the depths of
`astro/rings.js`: lit or shining through (single scattering on either side), brighter away from the Sun, with the planet's shadow across them, and hiding the stars as far as they are dense.
By night they are drawn much dimmer than they would be to an eye used to the dark, and light the clouds.

**The Moon and Mercury** have no air, and the sky is black by day. Their dust follows McEwen's (1991) lunar law, between Lommel–Seeliger at full and Lambert at half
phase, with the opposition surge about one's own shadow; the exposure follows the look, since the ground is some three times brighter down-Sun. Craters take the same share of the ground at every
size (equilibrium, slope −2), fresh ones a fifth as deep as wide (Pike 1977); stones follow the Surveyors' N ~ D^−2.1. Shadows have the half-shade of the Sun's true width there; by lunar
night the Earth throws them, as wide as it is. Earthshine is shown brighter than it is.

**Venus** is what Venera 9, 10, 13 and 14 showed: plates of basalt, dark grit, an orange overcast that is only a little brighter on the Sun's side, no shadows. Nothing in the sky is ever
seen from there (`worldTraits('venus', 'ground').veiled`). The faint drift of the deck is illustrative.

**Mars** has stones by Golombek & Rapp's (1997) exponential law with each site's own share of ground under rock (Ares Vallis 17 %, Chryse 8.5 %, Jezero 6.5 %, Meridiani under 1 %, with its
spherules). Round the landing sites stands what stands there, as smooth bodies with bearings, distances and heights from the missions' maps: Mount Sharp (37 km at 140°, 5.3 km) and
Gale's rim, Jezero's delta front, Kodiak and rim, the Twin Peaks (0.9 and 1.0 km, some 35 m). Its slopes, beds and every single stone are made up; elsewhere on Mars so are the hills.

**The giants' clouds.** No camera has been among them. The finest pictures show half a kilometre (Cassini, Saturn) to eleven (Voyager 2, Neptune) a pixel, so every shape smaller than that is
made up. What is known gives each planet its character. Jupiter has broad sheets of ammonia cloud whose thickness changes over some tens of kilometres (Banfield et al. 1998), and here and there groups of "pop-ups" that stand
3 to 13 km over them by their shadows (Orton et al. 2020): soft sheets here, with a few groups of towers from some 30 km off. Saturn has long threads, and puffs "resembling terrestrial cumulus" under its haze (Ingersoll et al. 2018). On Uranus and
Neptune the layers below are haze with methane ice, not a closed deck (Irwin et al. 2022): a low swell, no towers; over Neptune streaks of methane ice hang some 50 km up and throw shadows, as Voyager 2 saw. Ammonia and methane ice are white; the
tint is the air's. Two liberties are taken, the same on all four: the deck is some ten times denser than what has been measured of it (8 to 14 a kilometre at its core), and one hangs closer over it, for a mist of the measured density, seen from within, has no shape at all.
No tower stands before the Earth where it was when one came.

---

## 7e. The Earth from beside another planet (`js/astro/host-worlds.js`, `rings.js`, `render/near-world.js`)

Seven worlds (Mercury, Venus, Mars, Jupiter, Saturn, Uranus, Neptune) can be looked past from space, the Earth just
off their edge. The model is Cassini's mosaic of 19 July 2013, "The Day the Earth Smiled".

**The way there** (`back`) is the straight line from the Earth to that place: on it the Earth's direction never changes, every other body's is computed from where the
camera is, and the planet appears where it would. Only the speed is invented (from 0.3 AU off the Earth to the planet in a second).

**Why the planet must hide the Sun.** Seen from a planet outside its orbit the Earth is never further from the Sun than asin(r⊕/r): at most 47° from
Mars, 12° from Jupiter, 6° from Saturn, 3° from Uranus, 2° from Neptune. From the giants it can only be seen
while something covers the Sun.

**The place.** The camera stands D equatorial radii from the planet's centre (Mercury and Venus 3.6, Mars 3.4, Jupiter, Uranus and
Neptune 4, Saturn 9, so that the whole ring system fits), at centre − c·D·R. Its direction c is found from E and S, the unit vectors
to the Earth and the Sun (`AE.BackdatePosition(t, planet, target, true)`, then again from the camera's own place: 0.03° for
Jupiter), and x, the angle between them:

- the sky between the limb and the Earth, g = min(1.4°, 0.55·x) (2.5° at most for the three near planets), and the Sun's depth
  behind the limb, δ = min(0.8°, 0.25·x). As g + δ < x a place exists where the Earth is free and the Sun is not;
- the angle A at the Earth between the Sun and the planet's centre from the triangle of the three, with ρ the limb's
  angular radius: cos(ρ − δ) = cos(ρ + g)·cos x + sin(ρ + g)·sin x·cos A, cos A held in 0.25 … 0.8;
- the planet stands below the Earth and on the Sun's side. Saturn stands below or above, whichever side its pole leans to: there
  the Earth is clear of the rings even at their widest (27°); where a dense ring still stands before it, other gaps are
  tried (0.4 to 1.3 of g);
- when the Earth passes the Sun the planet swings from one side to the other (tanh of the Sun's angle east of the Earth over 0.2°
  to 4°), through straight below, and in those days the Sun stands free beside the limb.

ρ is the true limb of the oblate spheroid in the Earth's direction (`limbAngle`: the tangency of c + t·w with the spheroid, stretched
along its pole to a sphere). Checked every 5 days over 2025–2055: the Sun is behind the limb on 95 to 96 % of days from each giant (the rest are the
days round its conjunctions, with the Earth within 0.3° of it from Uranus and Neptune, 1.3° from Jupiter, 2.7° from Saturn), the
Earth is always outside the limb, and it is behind dense rings on 5 of 2192 days, all Saturn's near its solstices of 2032 and 2047. From Mars the Sun is hidden
on half of the days, from Venus on a fifth, from Mercury on a tenth: there the Earth may stand anywhere up to 180° from it, and the
planet shows its day side. `near.sunHidden`, `earthHidden`, `earthLost` (within 1.5° of a free Sun) say which it is.

**The frame.** North is the Earth's direction, up is ecliptic north at right angles to it: the Earth stays at altitude and
azimuth 0 and the planet where it was composed. No refraction, no extinction, no horizon; `above` means not behind the globe or rings
that let less than a tenth of the light through; the Sun's altitude reads −90° so that the rules of the night hold.

**The globe.** One ray per pixel against the spheroid (IAU 2015 radii and flattenings, the IAU pole and prime meridian of the instant:
`AE.RotationAxis`), lit from the true Sun. Maps are by Solar System Scope (CC BY 4.0), centred on the prime meridian; Jupiter's is turned so that its
Great Red Spot stands where `grsLongitudeDeg` has it. Jupiter's moons (`AE.JupiterMoons`) are balls of their true size at their
true places: from 4 radii out the observer is inside Io's orbit.

**The rings** (`astro/rings.js`). Saturn's optical depth along the radius is read from Solar System Scope's ring map
(`scripts/build-rings.mjs`): laid on the outer edges of the B ring (117 507 km) and the A ring (136 780 km), its alpha turned into normal
optical depth so that each ring has the depth stellar occultations give it (C 0.1, B 1 to 4, Cassini Division 0.1 to 0.3, A 0.5 to 0.9). Light comes
through or off a layer of depth τ by single scattering: with a = τ/μ₀ and b = τ/μ, b·(e⁻ᵃ − e⁻ᵇ)/(b − a) through it and
b/(a + b)·(1 − e⁻⁽ᵃ⁺ᵇ⁾) off its sunny face; that is why the C ring and the Cassini Division shine from behind and the B ring is dark. The
globe's shadow falls across them by the same ray test. The faint rings (Jupiter's main ring 122 500 to 129 000 km; Uranus's nine, λ and ε; Neptune's
Galle, Le Verrier, Adams; Saturn's D, F and G) are dust, which scatters forward: invisible from the sunny side, they
show against the light. Their radii are measured, their brightness is only put in order.

**What is illustrative.** The air: an exponential layer with the planet's own colours, drawn about four times too tall (scale height
0.003 to 0.005 radii; Saturn's 60 km would be half a pixel), its extinction along the grazing path reddening what comes through low
down. That the rim burns where the Sun went down and dies away along the limb follows from the geometry: the light that
reaches the air there has dipped ever deeper on its way. Its brightness, like that of the night side (starlight, a last dusk, on Saturn the
light of the rings), is tuned by eye, so that the night side is no hole. The Earth is never drawn fainter than magnitude 0.6
(it is +3 to +5 from Uranus and Neptune). The Sun's corona beyond Mercury's airless edge falls off as the 2.4th power of the distance.

---

## 8. Accuracy budget

| Source of error | Typical size | Notes |
|---|---|---|
| Astronomy Engine positions, 1800–2200 | ≲ 1′ | Checked by its author against JPL Horizons and NOVAS. Planets from truncated VSOP87; the Moon from the *Improved Lunar Ephemeris* (Brown's theory) as adapted by Montenbruck & Pfleger. |
| Outside 1800–2200 | grows with distance from 2000 | The uncertainty in ΔT (the Earth's irregular rotation) dominates far from the present. It is about a minute of time around the year 1000, which is 0.25° of Earth rotation. Toward 3000 it grows to tens of minutes, because ΔT must be extrapolated. That moves where on Earth a given sky is seen by several degrees of longitude. The truncated series also lose precision. Hence the "Reduced accuracy" badge. |
| Frame consistency: our Earth matrix against `Rotation_EQJ_HOR` | 0.007″ measured | The test bound is 0.05″ over 300 random epochs and sites, 1900–2150. |
| Drawn (astrometric) against tabulated (apparent) direction | ≤ 20.8″ measured | Annual aberration. Refraction is added on top in the tables. The Moon's `dirS` is made astrometric too, so drawn Sun–Moon and star–Moon separations are the apparent ones (§4). |
| Eclipse contacts at the observer (obscuration, sky-view discs, panel) against `AE.SearchLocalSolarEclipse` | < 0.1 s measured | Same discs and radii as AE. The 0.5 s frame-snapshot cadence bounds the visible lag. |
| Planet medallions and the eyepiece portrait | geometry exact, size magnified | Phase, pole, ring opening and the Galilean moons' sides and flags follow the models (moon flags within ~1 min); Jupiter's and Saturn's belts, the Red Spot's longitude, Mars's markings and the moons' spacing beyond the limb are illustrative (§4). |
| Baily's beads, corona, prominences | illustrative | Placed by the true contact geometry, but the limb profile (±2.2″, no libration) and the corona's streamers, plumes and prominences are invented per date. Bead timing is typical to a few seconds. |
| Standing on Mars: directions and the local frame | ≲ 1′ (AE), site on a sphere | Mars-centred vectors from `BackdatePosition`; the IAU rotation model is good to arcminutes; planetocentric latitude on a sphere (≤ 0.34° from planetographic). Drawn low objects keep the Earth's refraction lift (≤ 0.6°). |
| Mars clock (MSD, LMST, Ls) | ≈ 1 s against Mars24 | ΔT from astronomy-engine instead of Mars24's leap seconds; mission sols assume the landing's local mean midnight. |
| Phobos and Deimos | ~1° (Phobos), illustrative badge | Mean elements without short-period terms; Phobos's sol-397 transit reproduced within 3 minutes. |
| Mars sky colour and dust extinction | illustrative | Tuned to rover images (§7c). |
| Pin on a sphere against the WGS84 ellipsoid | ≤ 21 km in position | ≤ 11″ on the Moon's direction from the pin (globe view, the umbra on the globe), negligible for everything farther. The sky view and the observer's obscuration use AE's WGS84 topocentric directions. The zenith direction is exact (geodetic). |
| Beam far endpoint at 2000 Earth radii | `camDist / 2000` rad | 0.1° at the default 3.4 ER view. The beam is a line from the pin, so seen from elsewhere it converges at 2000 ER. |
| Polar motion (ignored) | ≤ 0.5″ (≈ 15 m) | |
| Star proper motion | < 1.7′ per millennium (stars under 100 mas/yr, left at J2000); ≲ 2′ (the 1,183 movers, linear, no radial velocity: 61 Cygni A 1.7′ and α Cen 1.1′ over ±1000 years) | §5d. Arcturus in 1000 within 1′ of a rigorous space-motion calculation. The max tier's deeper stars do not move. |
| Star distances and light-times | Hipparcos σ_ϖ (Betelgeuse ± 13 %) | §5e. The departure year is rounded to that error. |
| Deep-sky objects | position ≤ 0.05°; distance 10–30 %; drawing illustrative | §5f. |
| Precession circle beyond 1000–3000 | 1–7° | Fixed obliquity and rate; labelled illustrative (§5d). Within 1000–3000 the track is Astronomy Engine's. |
| Refraction model | several ′ near the horizon | Real refraction depends on temperature and pressure. Rise and set times are good to about a minute. The sky view draws the same model (§6). |
| Light of the day buttons, "Where is the Sun setting now" (`js/astro/light.js`) | about 0.02° in the Sun's altitude, refraction left out: a minute or two | A low-precision Sun, quick enough to ask hundreds of cities. The almanac's times are computed separately. |
| Weather in the sky view | as good as the service: an hour, 9–25 km | Amounts are data, shapes of clouds are not (§6b). |
| Aurora oval | a few degrees of latitude | Starkov's statistical oval for a chosen Kp, not live activity; centred dipole instead of corrected geomagnetic coordinates; the dipole held at 1900 or 2030 outside those years. Arcs, rays and their motion are illustrative (§6b). |
| Snow and sea ice on the globe | about a degree, a week or two | The mean year of the records, not the weather of the day (§6b); the southern mountains' season is an estimate. |
| 'Point at the sky' heading | 5–15° until aligned | Phone compasses are magnetic and easily disturbed; 'Align' on a body removes the offset for that place and phone. The UI says 'approximate'. |
| Hand units ('fists') | ±20 % | Hands and arms differ; the wording says 'about'. |
| Skyline of the real surroundings | about 0.1° for mapped heights nearby; larger where a height is a default | Bodies set behind it before the almanac's (mathematical-horizon) times; the layer can be turned off. |
| Float32 on the GPU | ≈ 0.01″ | Unit vectors in single precision. |
| Solar-system zoom: Earth→body line against the beam | ≤ 25″ (planets), ≤ 1° (Moon) | Geocentric against topocentric direction; distances to scale, bodies enlarged (§4). In AU on the GPU the orrery's points are good to ~10⁻⁷ AU (≈ 15 km) near the Earth. |
| Sub-points, footprint | geocentric | The footprint is the hemisphere where the body's geocentric direction is above the horizon. Parallax and refraction are not applied. It is a guide, not a contact time. |
| World map twilight lines | ≲ 1° of solar altitude | Geocentric and unrefracted, from the sphere's normal (§6c); the panels use the topocentric, refracted Sun. |
| Parallax distance (two places) | ≲ 1 % | Small-angle triangulation over the pins' chord (§6c). |
| Halley's Comet | < 0.3′ against Horizons (same orbits); ≈ 1° absolute in 1066 and 1456 | Two-body propagation within ±1.5 years of each perihelion (§5b). Tails illustrative. |
| Guest stars | position exact (remnant); brightness ±1 mag | Light curves are templates between the recorded dates (§5a). |
| Spacecraft | ≤ 0.001° (0.01° JWST) | Hermite knots against Horizons; straight-line 'projected' past 2100 / 2050 (§5c). |
| Satellites (SGP4) | ≤ 1 mm against Vallado's vectors; a few km a day from the elements' epoch | The propagator is exact to the published test cases; the error is the element set's own (§5c′). Shown within 14 days of the epoch only. |
| Satellite brightness | ±0.5 mag (standard magnitudes), more with attitude | Diffuse-sphere phase law; glints and tumbling not modelled (§5c′). |
| Earth's shadow on a satellite | a few seconds | Geometric Earth disc, no atmosphere; penumbra from the Sun's disc (§5c′). |
| Calendar | exact | Julian before 15 Oct 1582 everywhere; the local adoption date is not modelled (§1). |
| Meteor-shower peaks | ≲ 1 h against the IMO calendar | λ☉ (J2000) + precession through `SearchSunLongitude` (§7b). Real maxima vary from year to year; outbursts are not modelled. |
| Meteor rates | a factor of ~2 | Expected values for one observer (ZHR, r, the radiant's altitude, the modelled sky's limiting magnitude). The meteors drawn are illustrative. |
| Star occultations | ~0.01° in separation, ~1 min in time | Fixed J2000 stars without proper motion or annual aberration; grazes near the Moon's limb may be misjudged (§7b). |
| Year planner | ~1° (planets, Sun), ~2.5° (Moon) | Analytic altitudes from one RA/Dec a night, no refraction or parallax (§7b). |
| Place search preview (`ui/location.js placeSky`) | Sun altitude ≤ 0.05°; sunrise/sunset ≲ 1 min within 90 min, a few min hours ahead in the Arctic; 'Moon up' ~0.5° near the horizon | 90° minus the great-circle distance to the readout's geocentric sub-point; the next crossing from the hour angle at 15°/h with the declination held; the Moon against Meeus' standard altitude +0.125° (mean parallax). A chip, not an almanac (tested against `SearchRiseSet`). |

**Validation.** The tests in `test/astro.*.test.mjs` check these values from SPEC §D.5:

- sidereal time on 2026-06-21 12:00 UTC is 5.98009 h (±1e-4 h);
- the subsolar point at that moment is +23.438°, +0.454°;
- the subsolar points at the 2026 March equinox and December solstice;
- Sirius and Betelgeuse positions from the decoded catalogue;
- `Constellation(5.919 h, 7.407°)` is Ori;
- the next global solar eclipse after 2026-10-11 is annular, on 2027-02-06;
- the Mars opposition of 2025-01-16 and its retrograde from about 7 Dec 2024 to 24 Feb 2025;
- the orrery's lines along each body's geocentric direction (to 1e-6 rad), its orbits at the right
  radii with the snapshot's Earth on its own, and Mars's sight lines turning back at the 2027
  opposition;
- `discVisibleFraction` against numerical integration;
- 200 random alt/az cases against `AE.Horizon`, within 30″;
- second and third contacts of the snapshot's obscuration and drawn discs within 1 s of
  `AE.SearchLocalSolarEclipse` for the eclipses of 2026, 2027 (total and annular) and 2028, and a
  Sky panel that never reads "Partial … 100.0 %";
- the globe's umbra half-width on 2027-08-02 (≈ 129 km) and totality's star limit (≤ 2.5);
- SGP4 against Vallado's published vectors for every near-Earth case (158 rows, ≤ 1 mm), GMST at
  J2000.0 and Vallado's example 3-5, the low-precision Sun against Astronomy Engine (0.02°), and
  each listed satellite pass visible from start to end;
- Polaris from the pole of date in 1000, 2000, 2026, 2100 and 3000 (6.21°, 0.74°, 0.63°, 0.46°,
  5.05°), the equinox entering Aquarius in 2597–2600, Arcturus's proper motion against a rigorous
  space-motion calculation (< 1′), and nine deep-sky positions against published J2000 values;
- eclipse paths against NASA (greatest point within 15 km, width within 8–10 km) for 2027-08-02,
  2026-08-12, 2027-02-06 and 2023-04-20, date-line-safe longitudes (2028-07-22), and Luxor's
  contacts and totality in the event card within 1 s of `AE.SearchLocalSolarEclipse`.

---

## 9. Sources

- **The air of the other worlds.** A. Seiff et al. (1998), *J. Geophys. Res.* 103, 22857, and U. von Zahn et al. (1998), *ibid.* 103, 22815 (Galileo probe);
  G. F. Lindal (1992), *AJ* 103, 967 (Saturn, Uranus, Neptune by radio occultation); A. Dalgarno & D. A. Williams (1962), *ApJ* 136, 690 (Rayleigh scattering of H₂);
  E. Karkoschka & M. G. Tomasko (2010), *Icarus* 205, 674 (methane); V. I. Moroz (2002), *Planet. Space Sci.* 50, 287, and R. G. Knollenberg & D. M. Hunten (1980), *J. Geophys. Res.* 85,
  8039 (Venus); M. G. Tomasko et al. (1999), *J. Geophys. Res.* 104, 8987, and M. T. Lemmon et al. (2015), *Icarus* 251, 96 (Mars's dust); C. Ren & A. R. MacKenzie (2007), *Atmos. Sci. Lett.* 8, 70 (erfcx).
- **The grounds.** A. S. McEwen (1991), *Icarus* 92, 298 (lunar photometry); R. J. Pike (1977) (crater shapes); E. M. Shoemaker & E. C. Morris (1970), *Icarus* 12, 188 (Surveyor's stones);
  M. Golombek & D. Rapp (1997), *J. Geophys. Res.* 102, 4117, and M. P. Golombek et al. (1997), *Science* 278, 1743 (Mars's stones, Ares Vallis); J. P. Grotzinger et al. (2012), *Space
  Sci. Rev.* 170, 5 (Gale); N. Mangold et al. (2021), *Science* 374, 711 (Jezero); B. A. Smith et al. (1989), *Science* 246, 1422 (Neptune's clouds).
- **Mars time.** M. Allison & M. McEwen (2000), "A post-Pathfinder evaluation of areocentric solar
  coordinates with improved timing recipes for Mars seasonal/diurnal climate studies", *Planet. Space
  Sci.* 48, 215; NASA GISS Mars24 Sunclock, "Algorithm and Worked Examples",
  <https://www.giss.nasa.gov/tools/mars24/help/algorithm.html>.
- **Mars's rotation.** B. A. Archinal et al. (2018), "Report of the IAU Working Group on Cartographic
  Coordinates and Rotational Elements: 2015", *Celest. Mech. Dyn. Astr.* 130, 22 (as coded in
  Astronomy Engine's `RotationAxis`).
- **Phobos and Deimos.** JPL SSD Planetary Satellite Mean Elements, <https://ssd.jpl.nasa.gov/sats/elem/>
  (MAR099; M. Brozović, R. A. Jacobson & R. S. Park 2025, "Revised Ephemerides of the Martian
  Satellites, Phobos and Deimos", *AJ*); R. A. Jacobson (2010), "The orbits and masses of the Martian
  satellites and the libration of Phobos", *AJ* 139, 668. Perseverance's sol-397 transit: NASA/JPL-Caltech/ASU
  Mastcam-Z release, 20 April 2022.
- **The Earth from Saturn.** NASA/JPL-Caltech/SSI, PIA17172, "The Day the Earth Smiled" (Cassini, 19 July 2013), for the
  picture's make-up and the look of rings and limb against the Sun.
- **Rings.** Saturn's radii and depths: J. N. Cuzzi et al. (1984) in *Planetary Rings*; J. E. Colwell et al. (2009) in *Saturn
  from Cassini-Huygens*. Jupiter: M. E. Ockert-Bell et al. (1999), *Icarus* 138, 188. Uranus: R. G. French et al. (1991) in
  *Uranus*. Neptune: C. C. Porco et al. (1995) in *Neptune and Triton*. The dust of Saturn's outer rings: M. Horányi et al. (2009) in
  *Saturn from Cassini-Huygens*.
- **The Earth's brightness.** A. Mallama & J. L. Hilton (2018), "Computing apparent planetary
  magnitudes for The Astronomical Almanac", *Astronomy and Computing* 25, 10.

- **JPL Horizons.** NASA/JPL-Caltech, <https://ssd.jpl.nasa.gov/horizons/>: spacecraft state
  vectors (`data/craft.json`), Halley's per-apparition elements and the reference ephemerides in
  `test/astro.comets.test.mjs` and `test/astro.craft.test.mjs` (retrieved 2026-11-04).
- **Satellites.** Element sets: CelesTrak (T. S. Kelso), <https://celestrak.org>, GP data of the 18th
  Space Defense Squadron (`data/tle.json`, retrieved 2026-11-04 and daily by the deploy). SGP4:
  D. A. Vallado, P. Crawford, R. Hujsak & T. S. Kelso (2006), "Revisiting Spacetrack Report #3",
  AIAA 2006-6753 (rev. 3), and F. R. Hoots & R. L. Roehrich (1980), *Spacetrack Report No. 3*; the
  verification files SGP4-VER.TLE and tcppver.out as distributed with python-sgp4 (B. Rhodes, MIT)
  (`test/fixtures/sgp4-vallado.json`, near-Earth cases). Low-precision Sun: *The Astronomical
  Almanac*, section C ("Low precision formulas for the Sun"). Standard magnitudes after the
  McCants / Heavens-Above convention (1000 km, 50 % illuminated), rounded estimates.
- **Halley's orbits.** D. K. Yeomans & T. Kiang (1981), "The long-term motion of comet Halley",
  *MNRAS* 197, 633. FK4 → FK5: E. M. Standish (1982), *A&A* 115, 20.
- **Historical supernovae.** F. R. Stephenson & D. A. Green (2002), *Historical Supernovae and their
  Remnants*, OUP; P. F. Winkler et al. (2003), *ApJ* 585, 324 (SN 1006); G. W. Collins et al.
  (1999), *PASP* 111, 871 (SN 1054); A. Ritter et al. (2021), *ApJL* 918, L33 (Pa 30, SN 1181);
  O. Krause et al. (2008), *Nature* 456, 617 (Tycho's).
- **Calendars.** E. G. Richards, "Calendars", in *Explanatory Supplement to the Astronomical
  Almanac* (3rd ed., 2013), ch. 15 (Julian Day Number algorithms).
- **Astronomy Engine.** Don Cross, <https://github.com/cosinekitty/astronomy>, MIT. This covers the
  API reference and the model notes on VSOP87, the lunar theory, IAU 2000B nutation, IAU 2006
  precession and Espenak–Meeus ΔT.
- **VSOP87.** P. Bretagnon & G. Francou (1988), "Planetary theories in rectangular and spherical
  variables: VSOP87 solutions", *A&A* 202, 309.
- **Lunar theory.** *Improved Lunar Ephemeris 1952–1959* (1954), after E. W. Brown. Also
  O. Montenbruck & T. Pfleger, *Astronomy on the Personal Computer*, Springer.
- **Precession.** N. Capitaine, P. T. Wallace & J. Chapront (2003), "Expressions for IAU 2000
  precession quantities", *A&A* 412, 567 (adopted as IAU 2006).
- **Nutation.** D. D. McCarthy & B. J. Luzum (2003), "An abridged model of the precession-nutation
  of the celestial pole" (IAU 2000B), *Celest. Mech. Dyn. Astr.* 85, 37.
- **ΔT.** F. Espenak & J. Meeus (2006), *Five Millennium Canon of Solar Eclipses*, NASA/TP-2006-214141.
- **Meteor showers.** International Meteor Organization, *Meteor Shower Calendar* (working list:
  λ☉ of maxima in J2000.0, radiants, drift, V∞, r, ZHR), <https://www.imo.net/resources/calendar/>.
  Activity slopes: P. Jenniskens (1994), "Meteor stream activity I. The annual streams", *A&A* 287, 990.
- **Bright-star positions** for occultations: the Hipparcos new reduction, F. van Leeuwen (2007),
  *A&A* 474, 653, via SIMBAD (CDS, Strasbourg).
- **Meeus.** J. Meeus (1998), *Astronomical Algorithms*, 2nd ed., Willmann-Bell. Used for
  refraction, rise and set, and the general methods.
- **Refraction.** Þ. Sæmundsson (1986), *Sky & Telescope* 72, 70.
- **Airmass.** F. Kasten & A. T. Young (1989), "Revised optical air mass tables and approximation
  formula", *Applied Optics* 28, 4735.
- **Star colours.** F. J. Ballesteros (2012), "New insights into black bodies", *EPL* 97, 34008.
- **Rotational elements.** B. A. Archinal et al. (2018), "Report of the IAU Working Group on
  Cartographic Coordinates and Rotational Elements: 2015", *Celest. Mech. Dyn. Astr.* 130, 22.
- **Daylight sky.** A. J. Preetham, P. Shirley & B. Smits (1999), "A Practical Analytic Model for
  Daylight", SIGGRAPH '99.
- **Moonlit and natural night sky.** K. Krisciunas & B. E. Schaefer (1991), "A model of the
  brightness of moonlight", *PASP* 103, 1033.
- **Light pollution.** M. F. Walker (1977), "The effects of urban lighting on the brightness of the
  night sky", *PASP* 89, 405. Shape after R. H. Garstang (1986), *PASP* 98, 364.
- **Limiting magnitude.** B. E. Schaefer (1990), "Telescopic limiting magnitudes", *PASP* 102, 212,
  in the SQM → NELM form used by Unihedron.
- **Bortle scale.** J. E. Bortle (2001), "Introducing the Bortle Dark-Sky Scale", *Sky & Telescope*
  101(2), 126. SQM bounds as commonly tabulated.
- **Zodiacal light.** Ch. Leinert et al. (1998), "The 1997 reference of diffuse night sky
  brightness", *A&AS* 127, 1 (Table 17).
- **Geomagnetic field.** P. Alken et al. (2021), "International Geomagnetic Reference Field: the
  thirteenth generation", *Earth Planets Space* 73, 49; IGRF-14 (IAGA V-MOD, 2024) for the 2025
  coefficients and 2025–2030 secular variation.
- **Auroral oval.** Ya. I. Feldstein & G. V. Starkov (1967), *Planet. Space Sci.* 15, 209;
  G. V. Starkov (1994), "Mathematical model of the auroral boundaries", *Geomagn. Aeron.* 34, 331;
  F. Sigernes et al. (2011), "Auroral oval nowcasting", *Opt. Pura Apl.* 44, 599 (Table 1 and the
  Kp–AL relation).
- **Snow cover.** R. L. Armstrong & M. J. Brodzik, *Northern Hemisphere EASE-Grid Weekly Snow Cover and Sea Ice Extent*, NSIDC;
  mean months by the NOAA Physical Sciences Laboratory.
- **Sea ice.** R. W. Reynolds et al. (2002), "An improved in situ and satellite SST analysis for climate", *J. Climate* 15, 1609
  (NOAA OI SST V2).
- **Cloud rendering.** M. Mikkelsen (2010), "Bump Mapping Unparametrized Surfaces on the GPU" (tried
  and not used, §6b); A. Schneider (2015), "The real-time volumetric cloudscapes of Horizon Zero
  Dawn" (Beer-powder), SIGGRAPH Advances in Real-Time Rendering.
- **Star data.** ESA (1997), *The Hipparcos and Tycho Catalogues*, ESA SP-1200, via d3-celestial
  (Olaf Frohn, BSD-3-Clause).
- **Parallaxes and proper motions.** F. van Leeuwen (2007), "Validation of the new Hipparcos
  reduction", *A&A* 474, 653, via NASA HEASARC (`hipnewcat`). Space motion: ESA (1997), *The
  Hipparcos and Tycho Catalogues*, Vol. 1, §1.2.8.
- **Deep-sky objects.** d3-celestial's messier.json; SEDS Messier database; NASA/IPAC Extragalactic
  Database (NED); W. E. Harris (2010 edition), *Catalog of Parameters for Milky Way Globular
  Clusters*; G. de Vaucouleurs et al. (1991), *Third Reference Catalogue of Bright Galaxies* (RC3).
- **Cities.** GeoNames gazetteer, CC BY 4.0.
