#!/usr/bin/env python3
"""Scanned materials and photographed rooms for the sky view (js/render/matter.js): ambientCG and Poly Haven, both CC0 1.0 (https://ambientcg.com, https://polyhaven.com).

  python scripts/build-matter.py [id ...]     data/raw/matter/<Asset>.zip (1K-JPG; fetched once, one after the other, if it is not there; never committed)
                                              -> data/matter/{1024,512}/<n>c.webp, <n>n.avif and index.json

  python scripts/build-matter.py rooms        data/raw/matter/rooms/<name>.hdr (2k; as above) -> data/matter/{1024,512}/r<n>.webp

Needs Pillow and numpy; the app needs neither. A scan gives a surface its variation, not its colour: that is the place's own. `c` holds how much lighter or darker, and of what other hue,
each point is than the scan's mean (sqrt(ratio) / 2: 128 is the mean itself), its hollows darkened; broad blotches are taken out in part, or one would see where a tile begins again.
`n` holds the relief (red, green: the slope along x and y) and how much rougher than the mean each point is (blue; half: as the mean), in full colour resolution.
A room is all that is seen from its middle, folded out from an octahedron with the ceiling in its middle, as light as sqrt(light) / 2, its mean at 0.18.
"""
import io, json, os, sys, urllib.request, zipfile
import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW, OUT = os.path.join(ROOT, 'data/raw/matter'), os.path.join(ROOT, 'data/matter')
# In the order of the layers (shaders/matter.glsl.js; layer 0 is the noise): name, asset, how wide a tile is (m), how much of its broad blotches goes, how much of its own hue stays.
LAYERS = [
    ('asphalt', 'Asphalt010', 1.6, .9, .3), ('asphaltOld', 'Asphalt026C', 3.2, .35, .3), ('concrete', 'Concrete034', 2.2, .5, .5), ('concreteOld', 'Concrete030', 2.6, .75, .6),
    ('plaster', 'Plaster003', 2.0, .8, .6), ('plasterOld', 'Plaster007', 3.0, .3, .9), ('peeled', 'PaintedPlaster016', 2.6, .1, 1), ('brick', 'Bricks105', 2.4, .4, .7),
    ('rubble', 'PavingStones153', 2.6, .3, .6), ('limestone', 'Concrete047A', 2.4, .5, .7), ('setts', 'PavingStones070', 1.15, .3, .8), ('boards', 'Planks023A', 1.9, .4, .7),
    ('boardsDark', 'Planks037A', 1.9, .3, .8), ('rust', 'Rust009', 1.8, .3, 1), ('kawara', 'RoofingTiles013A', 2.9, .5, .5), ('clay', 'RoofingTiles014B', 2.9, .3, .9),
    ('barkRidged', 'Bark012', 1.0, .5, .7), ('barkPlates', 'Bark007', 1.0, .2, .9), ('gravel', 'Ground108', 1.5, .4, .8), ('soil', 'Ground103', 2.2, .5, .8), ('grass', 'Grass004', 1.4, .7, .6),
    ('render', 'PaintedPlaster017', 2.4, .5, .5), ('stains', 'Concrete036', 3.4, .1, .4), ('tiles', 'Tiles141', 2.0, .2, .6),
]


# In the order of the shader (matter.glsl.js ROOMS): shops and places to eat, homes, offices.
ROOMS = ('decor_shop phone_shop comfy_cafe warm_restaurant_night warm_restaurant carpentry_shop_02 art_studio colorful_studio artist_workshop workshop bush_restaurant museum_of_ethnography '
         'hotel_room lythwood_room reading_room relax_inn_seaview_suite anniversary_lounge wooden_lounge kiara_interior old_room '
         'poly_haven_studio sculpture_exhibition vintage_measuring_lab photo_studio_loft_hall').split()


def radiance(b):
    """A Radiance picture (RGBE, run-length coded line by line)."""
    i = b.index(b'\n\n') + 2
    j = b.index(b'\n', i)
    _, h, _, w = b[i:j].split()
    h, w, p, out = int(h), int(w), j + 1, []
    for _ in range(h):
        p += 4
        line = bytearray()
        while len(line) < 4 * w:
            n = b[p]
            if n > 128:
                line += b[p + 1:p + 2] * (n - 128)
                p += 2
            else:
                line += b[p + 1:p + 1 + n]
                p += 1 + n
        out.append(np.frombuffer(bytes(line), np.uint8).reshape(4, w).T)
    a = np.stack(out).astype(np.float64)
    return a[..., :3] * np.exp2(a[..., 3:] - 136)


def room(n, name):
    f = os.path.join(RAW, 'rooms', name + '.hdr')
    if not os.path.exists(f):
        os.makedirs(os.path.dirname(f), exist_ok=True)
        q = urllib.request.Request(f'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/{name}_2k.hdr', headers={'User-Agent': 'material-fetch/1'})
        open(f, 'wb').write(urllib.request.urlopen(q, timeout=120).read())
    a = radiance(open(f, 'rb').read())
    h, w = a.shape[:2]
    a = np.minimum(a, np.quantile(a, .995))
    a *= .18 / np.median(a @ [.2126, .7152, .0722])
    a = np.minimum(a / (1 + a / 9), 4)
    # Four looks to each point of the octahedron.
    N = 2048
    t = (np.arange(N) + .5) / N * 2 - 1
    x, y = np.meshgrid(t, t)
    z = 1 - np.abs(x) - np.abs(y)
    k = np.maximum(-z, 0)
    x, y = x - np.sign(x) * k, y - np.sign(y) * k
    l = np.sqrt(x * x + y * y + z * z)
    v = np.arccos(np.clip(z / l, -1, 1)) / np.pi * h
    u = (np.arctan2(x, y) / (2 * np.pi) + .5) * w
    o = a[np.clip(v.astype(int), 0, h - 1), np.clip(u.astype(int), 0, w - 1)]
    size = 0
    for side in (1024, 512):
        g = os.path.join(OUT, str(side), f'r{n}.webp')
        Image.fromarray(np.uint8(np.clip(np.sqrt(shrink(o, side)) / 2, 0, 1) * 255 + .5)).save(g, quality=74, method=6)
        size += os.path.getsize(g)
    print(f'r{n:<2} {name:26} {size / 1e6:.2f} MB')


def raw(asset):
    f = os.path.join(RAW, asset + '.zip')
    if not os.path.exists(f):
        os.makedirs(RAW, exist_ok=True)
        q = urllib.request.Request(f'https://ambientcg.com/get?file={asset}_1K-JPG.zip', headers={'User-Agent': 'material-fetch/1'})
        data = urllib.request.urlopen(q, timeout=90).read()
        if data[:2] != b'PK':
            raise SystemExit(f'{asset}: no archive came back; try again later')
        open(f, 'wb').write(data)
    return zipfile.ZipFile(f)


def picture(z, kind, mode):
    name = next((n for n in z.namelist() if n.endswith(f'_{kind}.jpg')), None)
    if not name:
        return None
    a = np.asarray(Image.open(io.BytesIO(z.read(name))).convert(mode)).astype(np.float64) / 255
    return np.concatenate([a, a]) if a.shape[1] == 2 * a.shape[0] else a      # (some are half as high as wide)


def broad(a, r):
    """Blurred over r pixels, round the tile's edge."""
    f = np.fft.fftfreq(a.shape[0])
    k = np.exp(-2 * (np.pi * r) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))
    return np.stack([np.fft.ifft2(np.fft.fft2(a[..., i]) * k).real for i in range(a.shape[2])], -1)


def shrink(a, n):
    k = a.shape[0] // n
    return a if k == 1 else a.reshape(n, k, n, k, -1).mean((1, 3))


def build(n, name, asset, size, flat, hue):
    z = raw(asset)
    c, nor, rou, ao = picture(z, 'Color', 'RGB') ** 2.2, picture(z, 'NormalGL', 'RGB') * 2 - 1, picture(z, 'Roughness', 'L'), picture(z, 'AmbientOcclusion', 'L')
    c = c / c.mean((0, 1))
    b = broad(c, 90)
    c = c / np.power(np.maximum(b, .05), flat)
    l = (c @ [.2126, .7152, .0722])[..., None]
    c = l + (c - l) * hue
    if ao is not None:
        c = c * (ao ** .6)[..., None]
    c = np.clip(c / c.mean((0, 1)), 0, 4)
    x, y = (nor[..., i] / np.maximum(nor[..., 2], .2) for i in (0, 1))
    # (How rough it is on the whole the shader says: scans of the same thing differ too much there.)
    r = np.clip(.5 + (rou - rou.mean()), 0, 1) if rou is not None else np.full(x.shape, .5)
    bytes_ = 0
    for side in (1024, 512):
        d = os.path.join(OUT, str(side))
        os.makedirs(d, exist_ok=True)
        ci = np.sqrt(shrink(c, side)) / 2
        q = shrink(np.stack([x, y, r], -1), side)
        # (A slope is written as the share of its length: steep ones keep their place in eight bits.)
        k = 1 / np.sqrt(1 + q[..., 0] ** 2 + q[..., 1] ** 2)
        ni = np.stack([q[..., 0] * k * .5 + .5, q[..., 1] * k * .5 + .5, q[..., 2]], -1)
        cf, nf = os.path.join(d, f'{n}c.webp'), os.path.join(d, f'{n}n.avif')
        Image.fromarray(np.uint8(np.clip(ci, 0, 1) * 255 + .5)).save(cf, quality=80, method=6)
        Image.fromarray(np.uint8(np.clip(ni, 0, 1) * 255 + .5)).save(nf, quality=66, subsampling='4:4:4', speed=5)
        bytes_ += os.path.getsize(cf) + os.path.getsize(nf)
    print(f'{n:2} {name:11} {asset:18} {bytes_ / 1e6:.2f} MB  slope {np.hypot(x, y).mean():.2f}')


if __name__ == '__main__':
    only = sys.argv[1:]
    if only and only[0] == 'rooms':
        for i, name in enumerate(ROOMS, 1):
            if len(only) == 1 or name in only:
                room(i, name)
        raise SystemExit
    for i, row in enumerate(LAYERS, 1):
        if not only or row[0] in only:
            build(i, *row)
    json.dump({'v': 1, 'credit': 'ambientCG and Poly Haven, CC0 1.0', 'rooms': ROOMS, 'layers': [[r[0], r[1], r[2]] for r in LAYERS]}, open(os.path.join(OUT, 'index.json'), 'w', newline='\n'))
