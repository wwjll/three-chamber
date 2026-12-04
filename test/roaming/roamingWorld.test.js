import assert from 'node:assert/strict';
import test from 'node:test';

import { boxDistance, footprintOf, makeBox, makeStairs, sceneDistance, segmentHitsBox } from '../../extend/roaming/boxes.js';
import { RoamingWorld } from '../../extend/roaming/RoamingWorld.js';

// Scatters a few random boxes strictly inside each chunk.
function scatter({ minX, minZ, size, random }) {
    const boxes = [];
    const count = 1 + Math.floor(random() * 4);
    for (let index = 0; index < count; index++) {
        const x = minX + 1 + random() * (size - 4);
        const z = minZ + 1 + random() * (size - 4);
        boxes.push(makeBox(x, 0, z, x + 1 + random() * 2, 0.5 + random() * 3, z + 1 + random() * 2));
    }
    return boxes;
}

test('RoamingWorld loads a square of chunks and unloads with a margin', () => {
    const world = new RoamingWorld({ generate: scatter, chunkSize: 10, loadRadius: 1, unloadMargin: 1 });
    assert.equal(world.update(5, 5), true);
    assert.equal(world.chunks.size, 9);
    assert.equal(world.update(6, 7), false, 'moving inside the focus chunk changes nothing');

    const version = world.version;
    world.update(15, 5);
    assert.equal(world.chunks.size, 12, 'the previous column stays loaded inside the unload margin');
    assert.equal(world.version, version + 1);

    world.update(100, 100);
    assert.equal(world.chunks.size, 9, 'distant chunks are dropped');
});

test('RoamingWorld regenerates identical chunks after unloading', () => {
    const world = new RoamingWorld({ generate: scatter, chunkSize: 10, loadRadius: 1, seed: 3 });
    world.update(0, 0);
    const before = structuredClone(world.getChunkAt(-5, 5).boxes);
    world.update(500, 0);
    assert.equal(world.getChunkAt(-5, 5), null);
    world.update(0, 0);
    assert.deepEqual(world.getChunkAt(-5, 5).boxes, before);

    const other = new RoamingWorld({ generate: scatter, chunkSize: 10, loadRadius: 1, seed: 4 });
    other.update(0, 0);
    assert.notDeepEqual(other.getChunkAt(-5, 5).boxes, before, 'the seed changes the content');
});

test('RoamingWorld rejects boxes outside their chunk', () => {
    const world = new RoamingWorld({ generate: ({ minX, minZ }) => [makeBox(minX - 1, 0, minZ, minX + 1, 1, minZ + 1)], chunkSize: 10 });
    assert.throws(() => world.update(0, 0), /outside its bounds/);
});

test('RoamingWorld queries match a brute-force scan', () => {
    const world = new RoamingWorld({ generate: scatter, chunkSize: 8, loadRadius: 2, seed: 9 });
    world.update(3, -4);
    const all = [];
    world.forEachBox((box) => all.push(box));
    assert.equal(all.length, world.boxCount);

    for (const [minX, minZ, maxX, maxZ] of [[-6, -9, 2, 0], [0, 0, 0.5, 0.5], [-30, -30, 30, 30], [10, -20, 14, -12]]) {
        const expected = all.filter(({ min, max }) => max[0] >= minX && min[0] <= maxX && max[2] >= minZ && min[2] <= maxZ);
        assert.deepEqual(new Set(world.queryBoxes(minX, minZ, maxX, maxZ)), new Set(expected));
    }

    const [box] = all;
    const [cx, cy, cz] = box.center;
    assert.equal(world.topHeight(cx, cz) >= box.max[1], true);
    assert.equal(world.isInside(cx, cy, cz), true);
    assert.equal(world.isInside(cx, box.max[1] + 50, cz), false);
});

test('sceneDistance combines the floor and boxes, and blending only lowers it', () => {
    const box = makeBox(0, 0, 0, 2, 3, 2);
    assert.equal(sceneDistance([box], 5, 1.5, 1), 1.5, 'the floor is closer than the box');
    assert.equal(sceneDistance([box], 3, 4, 1), Math.hypot(1, 1));
    assert.equal(boxDistance(box, 1, 1.5, 1), -1);
    for (const [x, y] of [[2.4, 0.4], [2.3, 0.2], [4, 1]]) {
        assert.equal(sceneDistance([box], x, y, 1, 0.6) <= sceneDistance([box], x, y, 1), true);
    }
    assert.equal(sceneDistance([box], 6, 3, 1, 0.6), 3, 'blending leaves distant surfaces untouched');
});

test('makeStairs climbs in both directions with a landing', () => {
    for (const sign of [-1, 1]) {
        const boxes = makeStairs({ x: 1, z: 2, axis: 0, sign, width: 2, steps: 4, rise: 0.3, run: 0.5, landing: 1 });
        assert.equal(boxes.length, 5);
        boxes.forEach(({ max }, index) => assert.ok(Math.abs(max[1] - 0.3 * Math.min(index + 1, 4)) < 1e-9));
        const [minX, minZ, maxX, maxZ] = footprintOf(boxes);
        assert.deepEqual([minZ, maxZ], [1, 3]);
        assert.deepEqual(sign > 0 ? [minX, maxX] : [maxX, minX], [1, 1 + sign * 3]);
        assert.equal(Math.abs(boxes[0].center[0] - 1), 0.25, 'the first step sits at the low edge');
    }
});

test('segmentHitsBox finds crossings and misses', () => {
    const box = makeBox(0, 0, 0, 1, 1, 1);
    assert.equal(segmentHitsBox(box, [-1, 0.5, 0.5], [3, 0, 0]), true);
    assert.equal(segmentHitsBox(box, [-1, 0.5, 0.5], [0.5, 0, 0]), false, 'the segment stops short');
    assert.equal(segmentHitsBox(box, [-1, 2, 0.5], [3, 0, 0]), false, 'parallel and above');
    assert.equal(segmentHitsBox(box, [-1, -1, 0.5], [3, 3, 0]), true);
});
