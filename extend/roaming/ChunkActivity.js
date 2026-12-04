/**
 * Watches a RoamingWorld and records which chunks were loaded and unloaded,
 * so debug views can flash them for a short while.
 *
 * The world itself keeps no history; this class diffs its loaded set whenever
 * `world.version` changes. A chunk that is cleared and regenerated under the
 * same key is a new object, so it counts as one unload plus one load.
 */
export class ChunkActivity {
    constructor(world, { lifetime = 1.5 } = {}) {
        this.world = world;
        this.lifetime = lifetime;
        this.known = new Map();
        this.version = NaN;
        // Recent events, oldest first: { type: 'load' | 'unload', chunkX, chunkZ, minX, minZ, maxX, maxZ, time }.
        this.events = [];
        this.loadedTotal = 0;
        this.unloadedTotal = 0;
    }

    /** Records changes since the last call and drops events older than `lifetime` seconds. */
    update(time) {
        const { world, known } = this;
        if (world.version !== this.version) {
            this.version = world.version;
            for (const [key, chunk] of known) {
                if (world.chunks.get(key) !== chunk) {
                    known.delete(key);
                    this.record('unload', chunk, time);
                    this.unloadedTotal++;
                }
            }
            for (const [key, chunk] of world.chunks) {
                if (!known.has(key)) {
                    known.set(key, chunk);
                    this.record('load', chunk, time);
                    this.loadedTotal++;
                }
            }
        }
        let kept = 0;
        for (const event of this.events) {
            if (time - event.time < this.lifetime) {
                this.events[kept++] = event;
            }
        }
        this.events.length = kept;
    }

    /** Age of an event as a fraction of `lifetime`, from 0 when it happened to 1 when it expires. */
    progress(event, time) {
        return Math.min(Math.max((time - event.time) / this.lifetime, 0), 1);
    }

    record(type, { chunkX, chunkZ, minX, minZ, maxX, maxZ }, time) {
        this.events.push({ type, chunkX, chunkZ, minX, minZ, maxX, maxZ, time });
    }
}
