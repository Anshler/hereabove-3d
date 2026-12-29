# Surfaces and rooms

What the sky view's walls, streets, roofs and shop windows are made of on High (`512/`) and Max (`1024/`). Made by `scripts/build-matter.py`; `js/render/matter.js` loads them and
`js/render/shaders/matter.glsl.js` says how they are read.

- `<n>c.webp`, `<n>n.avif`: a scanned surface, how its colour varies and its relief. From [ambientCG](https://ambientcg.com/), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- `r<n>.webp`: an empty shop, home or office, all round. From [Poly Haven](https://polyhaven.com/), CC0 1.0.

`index.json` lists the originals by name. The colours of a place are its own: a scan only says how much each point differs from the mean.
