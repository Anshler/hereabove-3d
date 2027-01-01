<div align="center">

# 🌍 Hereabove 3D

### A real-time 3D digital twin of Earth and its sky. Any street, any moment in 2,000 years.

[![Launch the app](https://img.shields.io/badge/%F0%9F%9A%80%20LAUNCH%20THE%20APP-free%2C%20in%20your%20browser-2f7fd6?style=for-the-badge)](https://anshler.github.io/hereabove-3d/)

[![CI](https://github.com/Anshler/hereabove-3d/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Anshler/hereabove-3d/actions/workflows/ci.yml) [![Website](https://img.shields.io/website?url=https%3A%2F%2Fanshler.github.io%2Fhereabove-3d%2F&label=live)](https://anshler.github.io/hereabove-3d/) [![Version](https://img.shields.io/github/package-json/v/Anshler/hereabove-3d?color=2f7fd6)](package.json) [![MIT licence](https://img.shields.io/github/license/Anshler/hereabove-3d?color=2f7fd6)](LICENSE) [![Stars](https://img.shields.io/github/stars/Anshler/hereabove-3d?style=social)](https://github.com/Anshler/hereabove-3d)

[![three.js r170](https://img.shields.io/badge/three.js-r170-black?logo=threedotjs)](https://threejs.org/) [![WebGL 2](https://img.shields.io/badge/WebGL-2-990000?logo=webgl)](docs/ARCHITECTURE.md) [![Vanilla JavaScript](https://img.shields.io/badge/vanilla-JavaScript-f7df1e?logo=javascript&logoColor=black)](docs/ARCHITECTURE.md) [![Zero dependencies](https://img.shields.io/badge/npm%20dependencies-0-brightgreen)](package.json) [![No build step](https://img.shields.io/badge/build%20step-none-brightgreen)](docs/DEVELOPMENT.md) [![Works offline](https://img.shields.io/badge/PWA-works%20offline-5a0fc8?logo=pwa)](docs/GUIDE.md)

[Any place](#-any-place-at-any-moment) · [Any weather](#-any-weather) · [Solar system](#-and-above-it-the-solar-system) · [Under the hood](#-under-the-hood) · [Run it](#-run-it-yourself) · [Guide](docs/GUIDE.md)

[![The app in Sky view: an October evening over Onomichi, Japan, with the place at the top, the time bar with the weather below and the list of planets on the right](docs/images/hero.jpg "34.4105, 133.2030")](https://anshler.github.io/hereabove-3d/#loc=34.4105,133.2030&n=Onomichi&cc=JP&tz=Asia/Tokyo&t=2026-10-22T08:09:00Z&view=sky&cam=s:236.5,9,74&up=45)

*Onomichi, Japan, a quarter of an hour before sunset. The hours and the weather sit in the bar below; the Sun, the Moon and every planet are on the right.*

</div>

> [!TIP]
> **Every picture on this page is a portal.** Click one and you stand in the same place, at the same moment, under the same sky.

## ✨ At a glance

- 🌍 **Any street on Earth**, with its real buildings, terrain and water in 3D
- 🗼 **22 famous buildings** in their true shape, from Big Ben to the Taj Mahal and the Forbidden City
- ⏳ **2,000 years of sky**, from the year 1000 to 3000
- ⛈️ **Real weather**, back to 1940 and 15 days ahead
- 🪐 **About 1 arcminute of precision** for the Sun, the Moon and the planets (years 1800–2200)
- 🎧 **The sound of an empty world**: wind, rain, now and then something far off, and between long silences a slow piece of music, mellow, nostalgic or strange with the hour and the weather, all made in code
- 🔒 **0 trackers**: no account, no install, no cookie banner

**Made for** stargazers, photographers chasing the golden hour, teachers, travellers, and anyone who misses a place.

## 🌆 Any place, at any moment

**Type an address. Seconds later you are standing there.** The real streets, buildings, water and hills, rebuilt in 3D from open map and
satellite data. Look around, click the ground to walk, or rise above the rooftops.

**Then grab the sky and pull.** Watch the Sun set, the planets wander, an eclipse arrive. Jump straight to dawn, golden hour or blue hour on the
timeline, or let a whole year pass every second. The light, the seasons and the weather follow. The streets and buildings stay as they are today.

| | |
|---|---|
| [![The elevated railway running off between the towers of downtown Chicago, seen from sixty metres up under broken clouds](docs/images/chicago.jpg "41.8776, -87.6262")](https://anshler.github.io/hereabove-3d/#loc=41.877600,-87.626200&spot=1&n=Chicago&cc=US&tz=America/Chicago&t=2026-06-20T20:00:00Z&view=sky&cam=s:350,-10,60&up=60&wx=broken) | [![A Manhattan street at sunrise, the sky mirrored in a glass front](docs/images/new-york.jpg "40.7527, -73.9790")](https://anshler.github.io/hereabove-3d/#loc=40.7527,-73.9790&n=New+York&cc=US&tz=America/New_York&t=2026-12-05T12:22:00Z&view=sky&cam=s:119,8,68&wx=broken) |
| Chicago, over the elevated railway on a June afternoon | New York, sunrise in December |

## ⛅ Any weather

**The weather that really was, on that day, in that place**, back to 1940, or the forecast up to 15 days ahead. Or play god: rain, fog, snow, a
thunderstorm.

| | |
|---|---|
| [![A plane tree and an old lamp on an empty quay by the Grand Canal, the house fronts mirrored in the water under summer clouds](docs/images/venice.jpg "45.4378, 12.3361")](https://anshler.github.io/hereabove-3d/#loc=45.437819,12.336094&spot=45.437912,12.335491,c0.88&n=Venice&cc=IT&tz=Europe/Rome&t=2026-06-20T11:16:42Z&p=0&view=sky&cam=s:253.81,-7.53,89.7&wx=broken) | [![A wide, empty avenue on a rainy evening, lamps and signs mirrored in the wet street](docs/images/tokyo-rain.jpg "35.6938, 139.7034")](https://anshler.github.io/hereabove-3d/#loc=35.6938,139.7034&n=Tokyo&cc=JP&tz=Asia/Tokyo&t=2026-06-14T10:35:00Z&view=sky&cam=s:109.6,6,72&wx=rain) |
| Venice, a quarter past one in June | Tokyo, a rainy evening in June |
| [![A parked car, a lone bicycle and an empty crossing under a heavy grey sky, a street climbing the hill beyond](docs/images/north-beach.jpg "37.8000, -122.4100")](https://anshler.github.io/hereabove-3d/#loc=37.8000,-122.4100&n=San+Francisco&cc=US&tz=America/Los_Angeles&t=2026-11-09T18:30:00Z&view=sky&cam=s:261.2,6,75&wx=overcast) | [![Low sunlight down a frozen, empty avenue, a halo round the Sun](docs/images/norilsk.jpg "69.3496, 88.2010")](https://anshler.github.io/hereabove-3d/#loc=69.3496,88.2010&n=Norilsk&cc=RU&tz=Asia/Krasnoyarsk&t=2026-02-24T05:00:00Z&view=sky&cam=s:176,3,70&up=25) |
| North Beach, San Francisco, overcast | Norilsk, −29 °C, as it was on 24 February 2026 |

*Zero retouching: all pictures are straight from the app on its Max setting. The weather was chosen for each, except in Onomichi and Norilsk,
where it is the real one.*

## 🪐 And above it, the solar system

- **Every planet, right now.** From space, a beam of light runs from your place to the Sun, the Moon and each planet. From the
  ground, the same beams become your line of sight.
- **What is up tonight.** When each planet rises and sets, how high it climbs, and whether you need binoculars.
- **Eclipses, where and when they happen.** Jump to one and watch the Moon's shadow arrive.
- **The real star sky.** 5,000 stars, the 88 constellations, the Milky Way, comets, satellites and the ISS.
- **The Earth from every other world.** Watch it rise over the Moon, find it as a blue star behind Saturn's rings, then go down: stand among the craters of the Moon and Mercury, in the dusk of Mars,
  or over the clouds of Jupiter, each under its own sky.
- **Two places at once.** Compare your sky with somebody else's, somewhere far away.

[![The Earth at night from space, beams running from Hanoi to the Moon and the planets](docs/images/globe.jpg "21.0285, 105.8542")](https://anshler.github.io/hereabove-3d/#loc=21.0285,105.8542&n=Hanoi&cc=VN&tz=Asia/Ho_Chi_Minh&t=2026-11-24T11:05:00Z&view=orbit&intro=0)

Every view is a link: share it, and others see the same place, moment and sky.
[Everything the app can do →](docs/GUIDE.md)

## 🔥 Under the hood

A whole planet, an astronomy engine and a weather archive, in plain JavaScript that any static host can serve.

- **Rendering that belongs in a game engine.** Volumetric clouds, global illumination, soft shadows, and wet streets that mirror every lamp, on
  [three.js](https://threejs.org/) and WebGL 2.
- **Procedural cities.** Over 40 regional building styles, from Amsterdam brick to Porto tiles, with fields that follow the farming calendar.
- **Serious data.** OpenStreetMap, Sentinel-2 satellite imagery, the ERA5 climate archive, the Hipparcos star catalogue.
- **Fast.** Web Workers build each neighbourhood in the background, and level of detail keeps it moving, from phones to gaming PCs.
- **Solid.** 1,500+ automated tests, and it installs as an offline app. (Streets and weather need a connection.)

Dig in: [Architecture](docs/ARCHITECTURE.md) · [Astronomy and accuracy](docs/ASTRONOMY.md) · [Development](docs/DEVELOPMENT.md)

## 🔬 What is real, and what is not

Big claims deserve small print. Here it is.

**✅ Real or calculated**

- Where the Sun, the Moon, the planets and the stars stand, to about 1 arcminute (years 1800–2200)
- Streets, buildings, water and hills
- Temperature, wind, rain, snow, fog and how cloudy it is

**📐 Estimated**

- The heights of buildings nobody has measured
- How wide the streets are
- How brightly the sky glows over cities

**🎨 Made up, to fit the place**

- Façades, windows and shop signs
- Single trees, plants, crops and street furniture
- The shapes of the clouds, single waves and flashes of lightning

More in [docs/ASTRONOMY.md](docs/ASTRONOMY.md).

## 🎮 Getting around

| Key | What it does |
|---|---|
| <kbd>/</kbd> | Search a place, a planet or a star |
| <kbd>V</kbd> | Globe ↔ Sky view |
| <kbd>P</kbd> or <kbd>Space</kbd> | Play / pause (on the ground, <kbd>P</kbd> only) |
| <kbd>[</kbd> · <kbd>]</kbd> · <kbd>N</kbd> | Slower · faster · back to now |
| Click the ground · <kbd>W</kbd> | Sky view: go there · go 15 m the way you look |
| <kbd>Space</kbd> · <kbd>Shift</kbd> | Sky view: hold to rise · hold to sink back down |
| <kbd>D</kbd> | Sky view: the next light of the day |
| <kbd>?</kbd> | All other keys |

On a phone: drag, pinch and tap. The app speaks English and Vietnamese (Tiếng Việt). If it runs slowly, or you have a strong graphics
card, change **Display → Graphics**.

## 🚀 Run it yourself

Three commands. Nothing to install but [Node.js](https://nodejs.org/) 22 or later, no build step.

```sh
git clone https://github.com/Anshler/hereabove-3d.git
cd hereabove-3d
npm start          # http://localhost:8080
```

`npm test` runs the test suite.

## 🔒 Privacy

Everything is calculated on your device. There is no tracking and no account. To draw the place you visit, the app downloads its
map, terrain, satellite picture and weather, so the services below can see roughly which place that is. Google and Source Cooperative
are asked only where the map lacks buildings or their heights. Display → **Real surroundings** and **Weather** turn this off.

## 🙏 Credits

The code is under the [MIT licence](LICENSE). It stands on the work of:

| What | From | Licence |
|---|---|---|
| Astronomy | [Astronomy Engine](https://github.com/cosinekitty/astronomy) by Don Cross | MIT |
| 3D engine | [three.js](https://threejs.org/) | MIT |
| Streets, buildings, water | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via [OpenFreeMap](https://openfreemap.org/) and OpenMapTiles; backup [VersaTiles](https://versatiles.org/) | ODbL |
| Buildings missing from the map | [Google-Microsoft-OSM Open Buildings](https://source.coop/vida/google-microsoft-osm-open-buildings) by VIDA, on Source Cooperative | ODbL |
| Famous buildings | OpenStreetMap's own 3D detail; shapes from the [3D Model Repository](https://3dmr.eu/) ([details](data/landmarks/README.md)) | ODbL; CC0 |
| Surfaces and rooms | [ambientCG](https://ambientcg.com/) and [Poly Haven](https://polyhaven.com/) ([details](data/matter/README.md)) | CC0 |
| Building heights | [Google Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal/) | CC BY 4.0 |
| Terrain | [Mapterhorn](https://mapterhorn.com/attribution); backup [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | various open licences |
| Ground colours | [Sentinel-2 cloudless](https://cloudless.eox.at) 2016 by EOX (contains modified Copernicus Sentinel data 2016) | CC BY 4.0 |
| Weather | [Open-Meteo](https://open-meteo.com/): national forecasts and the ERA5 archive (Copernicus Climate Change Service, ECMWF) | CC BY 4.0 |
| Earth and Moon textures | [Solar System Scope](https://www.solarsystemscope.com/textures/); Moon also from NASA imagery | CC BY 4.0; public domain |
| Stars, constellations, Milky Way | ESA Hipparcos, via [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn | BSD-3-Clause |
| Cities and place search | [GeoNames](https://www.geonames.org/); online search by Open-Meteo, [Photon](https://photon.komoot.io/) and [Nominatim](https://nominatim.openstreetmap.org/) | CC BY 4.0; ODbL |

Full notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<div align="center">

**If it made you look up, [leave a ⭐](https://github.com/Anshler/hereabove-3d).** It helps others find it.

</div>
