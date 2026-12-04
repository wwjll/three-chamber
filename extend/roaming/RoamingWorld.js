import { hashCoords, mulberry32 } from './random.js';

/**
 * An endless world of axis-aligned boxes, generated in square chunks around a
 * moving focus point.
 *
 * Each chunk's content is a pure function of its coordinates and the world seed.
 * The generator receives a random source seeded from both, so a chunk that was
 * unloaded regenerates exactly when the focus comes back. Chunks within
 * `loadRadius` of the focus chunk are loaded, and chunks farther than
 * `loadRadius + unloadMargin` are dropped. The margin keeps chunks from
 * flickering in and out when the focus walks along a chunk border.
 *
 * Contract: every box a chunk generates lies inside that chunk's xz bounds.
 * Point queries then only need the chunk under the point, and rectangle
 * queries only the chunks the rectangle overlaps. A violation throws when the
 * chunk loads.
 */
export class RoamingWorld {
    /**
     * @param {object} options
     * @param {(chunk: { chunkX: number, chunkZ: number, minX: number, minZ: number, size: number, random: () => number }) => object[]} options.generate
     *   Returns the boxes of one chunk, built with `makeBox` or `makeStairs`.
     */
    constructor({ generate, chunkSize = 16, loadRadius = 2, unloadMargin = 1, seed = 0 }) {
        this.generate = generate;
        this.chunkSize = chunkSize;
        this.loadRadius = loadRadius;
        this.unloadMargin = unloadMargin;
        this.seed = seed;
        this.chunks = new Map();
        // Incremented whenever the loaded set changes, so renderers know when to rebuild.
        this.version = 0;
        this.focusX = NaN;
        this.focusZ = NaN;
    }

    /** Loads and unloads chunks around a world position. Returns true when the loaded set changed. */
    update(x, z) {
        const focusX = Math.floor(x / this.chunkSize);
        const focusZ = Math.floor(z / this.chunkSize);
        if (focusX === this.focusX && focusZ === this.focusZ) {
            return false;
        }
        this.focusX = focusX;
        this.focusZ = focusZ;

        let changed = false;
        const keepRadius = this.loadRadius + this.unloadMargin;
        for (const [key, chunk] of this.chunks) {
            if (Math.max(Math.abs(chunk.chunkX - focusX), Math.abs(chunk.chunkZ - focusZ)) > keepRadius) {
                this.chunks.delete(key);
                changed = true;
            }
        }
        for (let chunkZ = focusZ - this.loadRadius; chunkZ <= focusZ + this.loadRadius; chunkZ++) {
            for (let chunkX = focusX - this.loadRadius; chunkX <= focusX + this.loadRadius; chunkX++) {
                const key = chunkKey(chunkX, chunkZ);
                if (!this.chunks.has(key)) {
                    this.chunks.set(key, this.createChunk(chunkX, chunkZ, key));
                    changed = true;
                }
            }
        }
        if (changed) {
            this.version++;
        }
        return changed;
    }

    /** Drops every chunk so the next `update` regenerates from scratch. */
    clear() {
        this.chunks.clear();
        this.focusX = NaN;
        this.focusZ = NaN;
        this.version++;
    }

    createChunk(chunkX, chunkZ, key) {
        const size = this.chunkSize;
        const minX = chunkX * size;
        const minZ = chunkZ * size;
        const maxX = minX + size;
        const maxZ = minZ + size;
        const random = mulberry32(hashCoords(chunkX, chunkZ, this.seed));
        const boxes = this.generate({ chunkX, chunkZ, minX, minZ, size, random });
        for (const { min, max } of boxes) {
            if (min[0] < minX || max[0] > maxX || min[2] < minZ || max[2] > maxZ) {
                throw new Error(`RoamingWorld: chunk (${chunkX}, ${chunkZ}) generated a box outside its bounds.`);
            }
        }
        // userData holds per-chunk data that callers derive lazily, such as scattered points.
        return { chunkX, chunkZ, key, minX, minZ, maxX, maxZ, boxes, userData: {} };
    }

    getChunkAt(x, z) {
        return this.chunks.get(chunkKey(Math.floor(x / this.chunkSize), Math.floor(z / this.chunkSize))) ?? null;
    }

    /** Collects the loaded chunks that overlap an xz rectangle. */
    chunksInRect(minX, minZ, maxX, maxZ, out = []) {
        out.length = 0;
        const size = this.chunkSize;
        for (let chunkZ = Math.floor(minZ / size); chunkZ <= Math.floor(maxZ / size); chunkZ++) {
            for (let chunkX = Math.floor(minX / size); chunkX <= Math.floor(maxX / size); chunkX++) {
                const chunk = this.chunks.get(chunkKey(chunkX, chunkZ));
                if (chunk) {
                    out.push(chunk);
                }
            }
        }
        return out;
    }

    /** Collects the loaded boxes whose footprint overlaps an xz rectangle. */
    queryBoxes(minX, minZ, maxX, maxZ, out = []) {
        out.length = 0;
        const size = this.chunkSize;
        for (let chunkZ = Math.floor(minZ / size); chunkZ <= Math.floor(maxZ / size); chunkZ++) {
            for (let chunkX = Math.floor(minX / size); chunkX <= Math.floor(maxX / size); chunkX++) {
                const chunk = this.chunks.get(chunkKey(chunkX, chunkZ));
                for (const box of chunk?.boxes ?? []) {
                    if (box.max[0] >= minX && box.min[0] <= maxX && box.max[2] >= minZ && box.min[2] <= maxZ) {
                        out.push(box);
                    }
                }
            }
        }
        return out;
    }

    /** Height of the highest box top over (x, z), or 0 on open floor. */
    topHeight(x, z) {
        let height = 0;
        for (const { min, max } of this.getChunkAt(x, z)?.boxes ?? []) {
            if (x >= min[0] && x <= max[0] && z >= min[2] && z <= max[2]) {
                height = Math.max(height, max[1]);
            }
        }
        return height;
    }

    /** Whether a point lies strictly inside any loaded box. */
    isInside(x, y, z) {
        return (this.getChunkAt(x, z)?.boxes ?? []).some(({ min, max }) =>
            x > min[0] && x < max[0] && y > min[1] && y < max[1] && z > min[2] && z < max[2]);
    }

    forEachBox(callback) {
        for (const chunk of this.chunks.values()) {
            chunk.boxes.forEach(callback);
        }
    }

    get boxCount() {
        let count = 0;
        for (const chunk of this.chunks.values()) {
            count += chunk.boxes.length;
        }
        return count;
    }
}

/** Packs integer cell or chunk coordinates in [-32768, 32767] into one non-negative integer key. */
export function chunkKey(chunkX, chunkZ) {
    return (chunkX + 32768) * 65536 + (chunkZ + 32768);
}
