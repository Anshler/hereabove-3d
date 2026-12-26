/**
 * Draws the plants' atlas (render/flora-atlas.js) off the main thread, once per size.
 * In: {unit}. Out: {width, height, levels}, transferred; then it ends.
 */
import { atlasSteps } from './flora-atlas.js';

addEventListener('message', ({ data }) => {
    const steps = atlasSteps(data.unit);
    let r;
    do r = steps.next(); while (!r.done);
    postMessage(r.value, r.value.levels.map((l) => l.buffer));
    close();
});
