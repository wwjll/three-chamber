/**
 * Deterministic hashing and seeded random numbers for procedural content that
 * has to regenerate identically every time the same coordinates are visited.
 */

/**
 * Hashes two integer coordinates and a seed into an unsigned 32-bit integer.
 * With seed 0 the result equals the plain two-coordinate hash.
 */
export function hashCoords(a, b, seed = 0) {
    return (Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(seed, 0x2c1b3c6d) ^ 0x9e3779b9) >>> 0;
}

/** Returns a generator of uniform numbers in [0, 1) seeded with an unsigned 32-bit integer. */
export function mulberry32(seed) {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
