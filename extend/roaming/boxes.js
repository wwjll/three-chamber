/**
 * Axis-aligned boxes standing on a floor plane at y = 0, plus the distance
 * field and segment queries that walking creatures and probes need.
 *
 * A box is `{ min, max, center, half, color }`, where the first four are
 * [x, y, z] arrays. Build boxes with `makeBox` so the derived fields stay in sync.
 */

export function makeBox(minX, minY, minZ, maxX, maxY, maxZ, color = 0xffffff) {
    return {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
        half: [(maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2],
        color,
    };
}

/**
 * Builds a straight flight of solid steps that rise from the floor.
 *
 * The flight starts at (x, z), the centre of its low edge, and climbs along
 * `axis` (0 for x, 2 for z) in the direction of `sign`. Step i covers
 * [i * run, (i + 1) * run] along the flight and is (i + 1) * rise tall. An
 * optional landing of length `landing` continues at the top height.
 */
export function makeStairs({ x, z, axis, sign, width, steps, rise, run, landing = 0, color }) {
    const across = 2 - axis;
    const origin = [x, 0, z];
    const boxes = [];
    const addSlab = (from, to, height) => {
        const min = [0, 0, 0];
        const max = [0, height, 0];
        min[axis] = origin[axis] + sign * (sign > 0 ? from : to);
        max[axis] = origin[axis] + sign * (sign > 0 ? to : from);
        min[across] = origin[across] - width / 2;
        max[across] = origin[across] + width / 2;
        boxes.push(makeBox(min[0], min[1], min[2], max[0], max[1], max[2], color));
    };
    for (let step = 0; step < steps; step++) {
        addSlab(step * run, (step + 1) * run, (step + 1) * rise);
    }
    if (landing > 0) {
        addSlab(steps * run, steps * run + landing, steps * rise);
    }
    return boxes;
}

/** Returns the xz footprint [minX, minZ, maxX, maxZ] that covers every box. */
export function footprintOf(boxes) {
    const footprint = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { min, max } of boxes) {
        footprint[0] = Math.min(footprint[0], min[0]);
        footprint[1] = Math.min(footprint[1], min[2]);
        footprint[2] = Math.max(footprint[2], max[0]);
        footprint[3] = Math.max(footprint[3], max[2]);
    }
    return footprint;
}

/** Exact signed distance from a point to a box: negative inside. */
export function boxDistance({ center, half }, x, y, z) {
    const qx = Math.abs(x - center[0]) - half[0];
    const qy = Math.abs(y - center[1]) - half[1];
    const qz = Math.abs(z - center[2]) - half[2];
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
}

/** Polynomial smooth minimum: equal to min() when the inputs differ by more than k, rounded within k. */
export function smoothMin(a, b, k) {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k / 4;
}

/**
 * Distance field of the floor plane and the given boxes. A positive `blend`
 * joins them with a smooth minimum of that radius, which rounds inner corners
 * so a surface walker can roll from the floor onto a wall.
 *
 * Only boxes within `y + blend` of the point horizontally can change the
 * result, so callers may pass the boxes found by a query of that radius.
 */
export function sceneDistance(boxes, x, y, z, blend = 0) {
    let distance = y;
    for (const box of boxes) {
        const solidDistance = boxDistance(box, x, y, z);
        distance = blend > 0 ? smoothMin(distance, solidDistance, blend) : Math.min(distance, solidDistance);
    }
    return distance;
}

/** Writes the normalized central-difference gradient of `sceneDistance` into `out` and returns it. */
export function sceneNormal(boxes, { x, y, z }, blend, out, epsilon = 0.01) {
    const nx = sceneDistance(boxes, x + epsilon, y, z, blend) - sceneDistance(boxes, x - epsilon, y, z, blend);
    const ny = sceneDistance(boxes, x, y + epsilon, z, blend) - sceneDistance(boxes, x, y - epsilon, z, blend);
    const nz = sceneDistance(boxes, x, y, z + epsilon, blend) - sceneDistance(boxes, x, y, z - epsilon, blend);
    const length = Math.hypot(nx, ny, nz);
    out.x = nx / length;
    out.y = ny / length;
    out.z = nz / length;
    return out;
}

/** Slab test of the segment start + t * delta, t in [0, 1], against a box. */
export function segmentHitsBox({ min, max }, start, delta) {
    let enter = 0;
    let exit = 1;
    for (let axis = 0; axis < 3; axis++) {
        if (Math.abs(delta[axis]) < 1e-9) {
            if (start[axis] < min[axis] || start[axis] > max[axis]) {
                return false;
            }
            continue;
        }
        const near = (min[axis] - start[axis]) / delta[axis];
        const far = (max[axis] - start[axis]) / delta[axis];
        enter = Math.max(enter, Math.min(near, far));
        exit = Math.min(exit, Math.max(near, far));
        if (enter > exit) {
            return false;
        }
    }
    return true;
}
