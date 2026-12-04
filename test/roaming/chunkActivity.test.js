import assert from 'node:assert/strict';
import test from 'node:test';

import { makeBox } from '../../extend/roaming/boxes.js';
import { ChunkActivity } from '../../extend/roaming/ChunkActivity.js';
import { RoamingWorld } from '../../extend/roaming/RoamingWorld.js';

function oneBox({ minX, minZ }) {
    return [makeBox(minX + 1, 0, minZ + 1, minX + 2, 1, minZ + 2)];
}

function countByType(events) {
    return {
        load: events.filter((event) => event.type === 'load').length,
        unload: events.filter((event) => event.type === 'unload').length,
    };
}

test('ChunkActivity records loads and unloads from the world version', () => {
    const world = new RoamingWorld({ generate: oneBox, chunkSize: 10, loadRadius: 1, unloadMargin: 0 });
    const activity = new ChunkActivity(world, { lifetime: 1 });
    world.update(5, 5);
    activity.update(0);
    assert.deepEqual(countByType(activity.events), { load: 9, unload: 0 });

    activity.update(0.2);
    assert.equal(activity.events.length, 9, 'an unchanged version records nothing new');

    world.update(15, 5);
    activity.update(0.5);
    assert.deepEqual(countByType(activity.events), { load: 12, unload: 3 });
    const unloaded = activity.events.filter((event) => event.type === 'unload').map((event) => event.chunkX);
    assert.deepEqual(unloaded, [-1, -1, -1], 'the column left behind is unloaded');
    assert.equal(activity.loadedTotal, 12);
    assert.equal(activity.unloadedTotal, 3);

    activity.update(1.2);
    assert.deepEqual(countByType(activity.events), { load: 3, unload: 3 }, 'events older than the lifetime expire');
    assert.equal(activity.progress(activity.events[0], 1.2), 0.7);
    activity.update(2);
    assert.equal(activity.events.length, 0);
});

test('ChunkActivity counts a cleared and regenerated chunk as an unload and a load', () => {
    const world = new RoamingWorld({ generate: oneBox, chunkSize: 10, loadRadius: 0, unloadMargin: 0 });
    const activity = new ChunkActivity(world);
    world.update(5, 5);
    activity.update(0);
    world.clear();
    world.update(5, 5);
    activity.update(0.1);
    assert.equal(activity.loadedTotal, 2);
    assert.equal(activity.unloadedTotal, 1);
    assert.equal(activity.known.size, 1);
    assert.equal(activity.known.get(world.getChunkAt(5, 5).key), world.getChunkAt(5, 5));
});
