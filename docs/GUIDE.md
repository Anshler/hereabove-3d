# Everything Hereabove 3D can do

The short version is the [README](../README.md). This is the long one.

## Features

- **A beam to every world.**
  - Nine glowing beams, one each for the Sun, the Moon and the seven planets, leave your location
    toward where each body is now.
  - The direction is corrected for the light's travel time.
  - Pulses run along each beam from the planet toward you while time runs fast.
  - A beam to a body below your horizon dives through the Earth as a faint dashed "x-ray".
- **A living Earth.**
  - Day and night with a soft, warm twilight band.
  - City lights only on the night side.
  - Snow and sea ice come and go with the seasons (the long-term average, not this year's).
  - Sun glint on the oceans, clouds with their shadows, and an atmosphere that glows blue at the
    limb and orange along the terminator.
- **The true sky.**
  - 5,044 Hipparcos stars at their catalogue positions, coloured by temperature.
  - The 88 constellations with names, and the Milky Way.
  - Bright-star names and optional equatorial grid, ecliptic and horizon grid.
- **The Moon at true scale and distance.** Its phase and libration are right by construction,
  and the Earth's shadow falls on it during a lunar eclipse.
- **Eclipses happen on their own.** The Moon's shadow crosses the Earth at the right place and
  time. Jump to an eclipse from the Events panel and fly over the shadow. While one is visible
  from where you are, the Eclipse companion counts down to each contact (Begins, Totality, Peak,
  Totality ends, Ends) and jumps to just before totality.
- **Sky view.** Press <kbd>V</kbd> to drop down to the ground. You stand under a daylight sky
  driven by the real Sun, the stars fade in with twilight, and there are cardinal points and an
  alt-az grid. Around you are the **real surroundings**: terrain, buildings, water and roads from
  open map data (this needs internet; the lit windows and street lamps are decoration). Where volunteers
  have not drawn the houses yet, as in most of Ho Chi Minh City, those found in satellite pictures stand
  in, with heights seen from orbit; shops, cafés and bus stops are where the map has them. Hold <kbd>Space</kbd> to rise above the rooftops and <kbd>Shift</kbd> to sink
  back to the ground. Click the ground and you **walk** there, up to 100 m at a time (a click on the light, or <kbd>Esc</kbd>, and you stay); the browser's Back takes you to where the walk began. The **weather** is real too: clouds, rain, snow and wet streets from the
  forecast (15 days ahead) or the record (back to 1940) for that place and moment. Clouds are drawn
  thinner than they are, so that the planets stay findable, and their shapes are not data.
- **A place with a mood.** Light bounces from the sunlit street into the shade and takes the walls'
  colour with it; shops and lamps light the pavement after dark; hills throw shadows into their
  valleys while the peaks still glow. Trees blossom, turn and lose their leaves with the season and
  the climate, grass and branches move in the wind, rain darkens the paving and draws the lamps out into long streaks, but only when it
  has really rained. (Façades, plants and street furniture are decoration, fitted to the region, the
  map and the satellite picture; the streets, houses, water and hills are the real ones.)
- **The light of the day.** Dawn, golden hour, blue hour and deep night stand on the time bar, each over the very time it comes
  where you are. Press one, and the light travels over the land on the way there. **Chase the sunset** (Explore) flies
  you to a city where the Sun is setting right now.
- **Beautiful places.** Twelve spots at a day and hour worth seeing (Explore): blossom in Tokyo, the
  Seine in June, first light on the Matterhorn, each under the weather there really was.
- **Every weather its own world.** A summer noon is full of light thrown back by sunny pavements and leaves; rain bends the
  lamps and shop windows behind each drop; fog is dark and close; in deep frost the town lies under blue ice, with a
  halo round the Sun; at dawn and dusk the streets burn. By day you start at the edge of an empty street, looking down it.
- **The moments people remember.** They come when and where nature has them, never otherwise. A thunderstorm lights the clouds from
  within, and now and then a bolt comes down behind the houses. When the Sun breaks into a shower, turn your back to it: there
  stands the rainbow. Under the aurora oval the northern or southern lights hang over the snow, the same curtains the globe shows
  at that moment. On an open coast the swell breaks and runs up the sand.
- **Weather to taste.** If you would rather see your street in rain, fog, snow or a thunderstorm, choose it; it is
  marked as imagined on the weather button beside the date, whose first choice brings the real weather back.
- **The sound of an empty world.** Nothing in it lives: wind that comes in gusts, leaves, rain as hard as it falls, thunder, waves, the hum of a
  street lamp. Now and then something far off. Between long silences a slow piece of music, mellow, nostalgic, yearning, strange or hardly there, as the
  hour and the weather have it. All made in code. It starts with your first click in the sky view; the speaker button turns it off,
  and off it stays.
- **It opens like a film.** The first visit is one shot: the globe, the beams, then down through the
  clouds to a street near you. Any key or click skips it, and later visits open where you left.
  Leave the mouse alone for a few seconds and the interface steps back; move it and it returns.
- **A time machine for the sky.** The Sun, the Moon, the planets, the stars, the light, the seasons and the weather follow the
  clock; streets and buildings stay as they are today.
  - Live mode, or any speed from −1 year/s to +1 year/s.
  - Step buttons that show their step (`1 h`): a minute, an hour, a day, a sidereal day, a lunar
    month or a year.
  - A scrubber in the sky's own colours (golden hour, violet twilight, indigo and night), with a
    thin band for when the Moon is up, one for the selected planet and gold bars over eclipses;
    a loop between two dates, and any year from 1000 to 3000.
  - The date button shows the time zone ("Greenwich, UTC+0", "This device, UTC+7" or "UTC") and
    opens the **Time** panel: go to a date (with quick jumps to sunset, midnight and sunrise),
    the step size, which way time runs, a loop between two moments, the time zone and the
    24-hour clock, and what the time bar's colours and marks mean.
- **Five panels: Up now, Details, Events, Explore and Display.** On a phone they sit in a tab bar
  at the bottom that is always there, under a sheet you drag up; tapping a world in the view
  raises the sheet to its details.
- **Up now.** A short summary first: day, twilight or night, when it is fully dark, sunset and
  sunrise, the Moon, and the light pollution in plain words ("City sky: stars to magnitude 4.1
  (Bortle 8)"), with an ⓘ that explains each term and a Change link to the sky conditions. Then
  every body, those above the horizon first: where it stands with a compass arrow, its rise or set,
  what it takes to see it ("easy to see", "needs binoculars", "hidden by daylight"), a countdown to
  the next rise and a 24-hour altitude sparkline. Then one **Charts**
  card with two charts:
  - **Sky dome:** the whole sky in one round chart (horizon, compass points, bright stars and
    constellation figures, the ecliptic, the Moon at its phase and every planet where it stands),
    looking up or mirrored like a map, with a tap to select. In Sky view it also shows the
    camera's field of view.
  - **Tonight:** dusk to dawn, when each world is up and how high, its best moment, and a drag to
    move through the night.
- **Details for the selected body.** Its name and tonight's verdict ("Excellent tonight, best
  around 00:34, 54° high in the south"), then at most four buttons: **Look at it**, **Telescope**,
  **Follow** (Sky view) and **⋯** (see the Earth from it, turn the globe toward it, compare from a
  second place). Then where it is and how to find it with your hands at arm's
  length, a light-time sentence such as "The light you see from Saturn left 1 h 21 min ago", the
  facts (altitude and azimuth, rise, transit and set, distance, magnitude, phase, angular size),
  More positions (the angle from the Sun, sky coordinates J2000 and of date, the overhead point),
  What these numbers mean, the Path and "Where it's up on Earth" switches, the eyepiece view and
  the year ahead.
- **Events for the next 12 months:**
  - Moon phases;
  - oppositions and conjunctions;
  - greatest elongations;
  - lunar and solar eclipses;
  - equinoxes and solstices;
  - meteor showers, occultations, the Moon near and far.
  - Every event says when and where to look **from your place** ("From here: 19:17, 22° up in the ENE"), or
    why it cannot be seen there. **Seen from here** leaves the others out.
  - Choosing one always shows it: the clock goes to its best moment, the view turns to it, and a chip
    says where that is ("Look south-east, 24° up"). If houses stand in the way, the view rises until
    they do not. **From space** shows the same event from outside: the planets in a line, the Moon
    between us and the Sun, its shadow on the ground. What is not seen from your place is shown from
    space at once, and **Go where it can be seen** takes you to the nearest larger city that sees it.
  - Each event's icon shows the event itself: the Moon's real phase, both planets of a pairing,
    the actual overlap of an eclipse.
  - Add to calendar: any event, or every eclipse of the next 12 months, as an .ics file made
    offline, with a reminder 30 minutes before and a link back to that sky.
  - The next 8 weeks first, then the rest of the year.
- **The Earth from every other world.** Tools → **See the Earth from…** (also in Explore, and under ⋯ of each
  body): from the Sun's side, over the edge of the Moon (Earthrise) or of any planet, where your home is
  a blue star with its distance and the age of its light beside it; and from there **Down to the ground**, or
  on the cloud tops of the giants: the black sky of the Moon and Mercury, the orange overcast of Venus, blue
  dusk on Mars, Saturn's rings from below. There you can turn round and look through the telescope, not walk.
  Where one comes down the Earth is up at that moment (on Venus nothing in the sky is ever seen). The ground and
  the clouds are made up, in the way these worlds are known to be; directions, sizes and the air are computed.
- **Explore.** Guided tours, the sky you were born under, Moments in history and Famous comets
  (each a link to that sky), the Earth from other worlds, a second place to compare with, and the landing
  sites on Mars.
- **Display.** **Graphics** first: Auto, Low, Medium, High or Max, with what each gives. Then every layer, grouped for the
  view you are in (the other view's layers in a group of their own), Reset layers, the sky's light pollution and aurora, night
  vision and About this app. Each group folds, says how it stands ("Stars · 6 of 6 on") and stays as you left it.
- **Put yourself anywhere, offline, and find anything in the sky.**
  - The place at the top is the search (<kbd>/</kbd>): about 1,600 cities, with no network needed.
    Each result shows its local time and its sky at that moment ('06:14 · sunrise in 12 min',
    'night, Moon up').
  - The same search finds the sky: planets, named stars, deep-sky objects such as M31, comets,
    guest stars, spacecraft and satellites ("Jupiter", "Sirius", "ISS", "Halley"), each with where
    it is up now. Choosing one selects it and opens Details.
  - Click the globe (with Undo), type coordinates in decimal or DMS, or use your location.
  - Online place search is an optional extra.
- **One toolbar, the same in every view.** `Globe | Sky | Map`, then **Tools** (on the globe:
  where to look from, Turn with the Earth, Reset the view; in Sky view: Follow, Telescope, the
  angle ruler, pointing the phone and long exposures), **Share** (link, postcard, time-lapse video)
  and **⋯** (shortcuts and mouse, interface tips, night vision, hide the interface, fullscreen,
  install, About). Every mode you enter (a viewpoint, the map, the telescope, following, the ruler,
  an exposure, a loop) shows a chip at the top of the view with its own way out, and
  <kbd>Esc</kbd> leaves the newest one first.
- **Deep links.** Every view is a shareable URL: place, time, speed, selection, layers, camera and the weather you imagined.
- **Works offline after the first visit.** The deployed site installs as a whole: every module and
  the star, city and event data are cached in the background on the first visit, so it opens with
  no network the next time. A new version downloads only what changed, waits, and says "A new
  version is ready · Reload" instead of mixing old and new files.
- **Fast everywhere.**
  - Three automatic quality tiers, with a governor that steps down when frames get slow, plus a
    manual Max (Display → Graphics) with 8K Earth maps and every effect at full detail, for fast GPUs.
  - The scene renders only when something changes.
  - A text mode with full sky tables and the Sky dome on devices without WebGL 2.
  - If the graphics keep resetting (a phone short of GPU memory), it steps down a quality tier for
    the session, and after a third reset within a minute it falls back to text mode, with Retry.
- **Report a problem.** Display → About this app → Copy diagnostics copies one JSON report (version, graphics, quality
  decisions, recent errors; never your location) to paste into a new issue, which the button next
  to it opens prefilled.
- **Accessible.** Full keyboard control, screen-reader announcements, focus rings that show
  over a bright sky, and the system's display settings: `prefers-reduced-motion`,
  `prefers-reduced-transparency` (solid panels), `prefers-contrast: more` (brighter text, edged
  panels and chips) and `forced-colors` (Windows High Contrast).
- **Night vision for real observing.** Display → Comfort → Night vision, <kbd>Shift</kbd>+<kbd>N</kbd> or
  the ⋯ menu turns the whole screen dim red, so your eyes stay dark-adapted, and keeps the
  screen awake (also in Sky view on a phone). It is a setting of the device, never part of a
  shared link.
- **Made for the device in your hand.** On a touch screen the tips talk in taps and drags, Help
  opens on the gestures (⋯ → Gestures and help), and small tips come one at a time, each when it
  helps (⋯ → Interface tips starts them over). It installs as an app: ⋯ → Install the
  app or Display → About this app, or Share → Add to Home Screen on an iPhone, with shortcuts to Sky view and Events.
- **In English or Vietnamese.** The interface follows the browser's language (Vietnamese for
  `vi…`, else English); Display → Language · Ngôn ngữ changes it, and `#lang=vi` or `#lang=en`
  in a link sets it for that visit. Numbers, dates and coordinates follow the language too.

## Keyboard, mouse and touch

| Key | Action |
|---|---|
| <kbd>P</kbd> or <kbd>Space</kbd> | Play / pause (<kbd>Space</kbd> rises instead in Sky view, over the real surroundings) |
| <kbd>Space</kbd> · <kbd>Shift</kbd> (or <kbd>PgUp</kbd> · <kbd>PgDn</kbd>) | Sky view: hold to rise above the rooftops · hold to sink back to the ground |
| <kbd>W</kbd> | Sky view: go 15 m the way you look |
| <kbd>[</kbd> / <kbd>]</kbd> | Slower / faster |
| <kbd>R</kbd> | Reverse time (also Time → Time runs) |
| <kbd>,</kbd> / <kbd>.</kbd> | Step −/+ 1 hour |
| <kbd>Shift</kbd>+<kbd>,</kbd> / <kbd>.</kbd> | Step −/+ 1 day (or Shift with a step button) |
| <kbd>Alt</kbd>+<kbd>,</kbd> / <kbd>.</kbd> | Step −/+ 1 sidereal day (or Alt with a step button) |
| <kbd>N</kbd> | Now (Live) |
| <kbd>1</kbd>–<kbd>9</kbd> | Select the Sun, Moon, Mercury … Neptune |
| <kbd>0</kbd> | Deselect |
| <kbd>Esc</kbd> | Close a menu or dialog, then leave the newest mode shown at the top of the view, then clear the selection |
| <kbd>V</kbd> · <kbd>M</kbd> | Globe ↔ Sky view · world map ↔ globe |
| <kbd>L</kbd> | Turn with the Earth, or hold the view still |
| <kbd>K</kbd> · <kbd>A</kbd> | Sky view: follow the selection, then the stars, then look freely · the angle ruler |
| <kbd>B</kbd> <kbd>C</kbd> <kbd>Shift</kbd>+<kbd>C</kbd> <kbd>Shift</kbd>+<kbd>M</kbd> <kbd>E</kbd> <kbd>G</kbd> <kbd>O</kbd> <kbd>T</kbd> | Beams, constellation lines, constellation names, Milky Way, ecliptic, equatorial grid, visibility footprint, path of the selected body |
| <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> | Search places and the sky |
| <kbd>D</kbd> | Sky view: the next light of the day (dawn, golden hour, blue hour, night …) |
| <kbd>S</kbd> | Share a link to this view |
| <kbd>Shift</kbd>+<kbd>S</kbd> | Sound of the place on or off |
| <kbd>F</kbd> | Fullscreen |
| <kbd>H</kbd> | Hide the interface |
| <kbd>Shift</kbd>+<kbd>N</kbd> | Night vision (dim red screen, kept awake) |
| <kbd>?</kbd> | Help |
| Arrows · <kbd>+</kbd> / <kbd>−</kbd> · <kbd>Home</kbd> | Rotate or look around · zoom · reset the view (also in Tools) |

With a mouse: click a world, its label or a row to select it, click the Earth to stand there
(Undo in the message), double-click to fly closer, drag to turn the globe or look around, and
scroll to zoom from a telescope's field out to the whole solar system. On a touch screen: drag
to turn the globe or look around, pinch to zoom, tap a world to meet it, tap the Earth to stand
there, double-tap to fly closer, and drag the time bar to travel in time.

## Accuracy

Positions come from [Astronomy Engine](https://github.com/cosinekitty/astronomy), which uses VSOP87
for the planets and a full lunar theory for the Moon, with IAU 2006 precession, IAU 2000B nutation
and ΔT. They are accurate to about **1 arcminute between 1800 and 2200**. Accuracy degrades
gradually outside that range, mostly because the Earth's past and future rotation (ΔT) is
uncertain, and the app marks those years "Reduced accuracy".

- **What is drawn.** Beams and glyphs show *astrometric J2000* directions, so they line up with
  the star catalogue.
- **What the tables show.** The tables give the *apparent* positions an observer would measure:
  of date, with aberration and atmospheric refraction.
- **The difference** is at most about 20″, plus refraction near the horizon.
- **Clouds** on the globe are illustrative, not live weather. In Sky view their amount and height come from
  the weather service; their shapes are made up.

[ASTRONOMY.md](ASTRONOMY.md) covers the frames, formulas, error budget and sources.
