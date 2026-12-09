import { Color } from 'three';

// A clay sculpture: an ordered list of primitives, each smoothly added to or
// carved from everything before it. The GLSL from createClayGlsl() and the
// JS evaluateClay() compute the same field; the JS side serves picking and
// bounds on the CPU.
//
// A shape is plain data so editors can copy it for undo:
//   { type, operation, position: [x, y, z], rotation: [x, y, z, w],
//     size: [x, y, z], blend, color: '#rrggbb' }
// size per type: SPHERE ellipsoid radii; BOX half extents, rounded by a
// quarter of the smallest; CAPSULE x radius, y half length along local Y;
// TORUS x major and y minor radius, in the local XZ plane.

// Four vec4 per shape. 32 shapes keep the array at 128 uniform vectors,
// inside the WebGL 2 minimum of 224 fragment vectors with the tracer's own.
const MAX_CLAY_SHAPES = 32;
const VEC4_PER_SHAPE = 4;

const ClayShapeType = Object.freeze({ SPHERE: 0, BOX: 1, CAPSULE: 2, TORUS: 3 });
const ClayOperation = Object.freeze({ ADD: 0, CARVE: 1 });

// Blend radius below which smooth min is replaced by a hard one in effect;
// keeps the division by k finite.
const MIN_BLEND = 1e-4;

function createClayGlsl() {
    return /* glsl */`
        #define MAX_CLAY_SHAPES ${MAX_CLAY_SHAPES}

        uniform vec4 clayShapes[MAX_CLAY_SHAPES * ${VEC4_PER_SHAPE}];
        uniform int clayShapeCount;

        // Rotates v by the unit quaternion q.
        vec3 clayRotate(vec4 q, vec3 v) {
            return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
        }

        // Ellipsoid bound by Inigo Quilez: close to the true distance near
        // the surface, which is where marching and blending need it.
        float claySphere(vec3 p, vec3 radii) {
            float k0 = length(p / radii);
            float k1 = max(length(p / (radii * radii)), 1e-8);
            return k0 * (k0 - 1.0) / k1;
        }

        float clayBox(vec3 p, vec3 halfExtents) {
            float rounding = 0.25 * min(halfExtents.x, min(halfExtents.y, halfExtents.z));
            vec3 q = abs(p) - halfExtents + rounding;
            return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - rounding;
        }

        float clayCapsule(vec3 p, float radius, float halfLength) {
            p.y -= clamp(p.y, -halfLength, halfLength);
            return length(p) - radius;
        }

        float clayTorus(vec3 p, float majorRadius, float minorRadius) {
            return length(vec2(length(p.xz) - majorRadius, p.y)) - minorRadius;
        }

        float clayShapeDistance(int index, vec3 p) {
            vec4 placement = clayShapes[index * 4];
            vec4 inverseRotation = clayShapes[index * 4 + 1];
            vec3 size = clayShapes[index * 4 + 2].xyz;
            vec3 local = clayRotate(inverseRotation, p - placement.xyz);
            int type = int(clayShapes[index * 4 + 3].w + 0.5);
            if(type == ${ClayShapeType.SPHERE}) {
                return claySphere(local, size);
            }
            if(type == ${ClayShapeType.BOX}) {
                return clayBox(local, size);
            }
            if(type == ${ClayShapeType.CAPSULE}) {
                return clayCapsule(local, size.x, size.y);
            }
            return clayTorus(local, size.x, size.y);
        }

        // Polynomial smooth union and subtraction (Quilez). The union also
        // blends color with the same weight, so seams take a gradient; a
        // carve keeps the color of the clay it cuts.
        //
        // A shape cannot change the field where its blend weight h clamps
        // to the "keep" end: a union needs shapeDistance >= d + k, a carve
        // shapeDistance >= k - d. Its distance is at least the distance to
        // its bounding sphere, so a shape whose sphere grown by k is that
        // far away is skipped without evaluating it. Most steps of a march
        // are near one or two shapes, so this removes most of the work.
        float clayField(vec3 p, out vec3 color) {
            float d = 1e5;
            color = vec3(1.0);
            for(int index = 0; index < MAX_CLAY_SHAPES; index++) {
                if(index >= clayShapeCount) {
                    break;
                }
                vec4 placement = clayShapes[index * 4];
                bool carve = placement.w < 0.0;
                if(length(p - placement.xyz) >= abs(placement.w) + (carve ? -d : d)) {
                    continue;
                }
                float shapeDistance = clayShapeDistance(index, p);
                float k = clayShapes[index * 4 + 2].w;
                if(!carve) {
                    float h = clamp(0.5 + 0.5 * (shapeDistance - d) / k, 0.0, 1.0);
                    d = mix(shapeDistance, d, h) - k * h * (1.0 - h);
                    color = mix(clayShapes[index * 4 + 3].rgb, color, h);
                } else {
                    float h = clamp(0.5 - 0.5 * (d + shapeDistance) / k, 0.0, 1.0);
                    d = mix(d, -shapeDistance, h) + k * h * (1.0 - h);
                }
            }
            return d;
        }

        // The unused color folds away once clayField is inlined.
        float sdfMap(vec3 p) {
            vec3 color;
            return clayField(p, color);
        }

        vec3 sdfAlbedo(vec3 p) {
            vec3 color;
            clayField(p, color);
            return color;
        }
    `;
}

function createClayUniforms() {
    return {
        clayShapes: { value: new Float32Array(MAX_CLAY_SHAPES * VEC4_PER_SHAPE * 4) },
        clayShapeCount: { value: 0 },
    };
}

// Layout per shape: position + reach, conjugate rotation (world to local),
// size + blend, linear color + type. The reach is the bounding radius plus
// the blend, the farthest the shape can change the field, and is negative
// for a carve.
function writeClayShapes(shapes, uniforms) {
    if (shapes.length > MAX_CLAY_SHAPES) {
        throw new Error(`[Clay] ${shapes.length} shapes exceed the limit of ${MAX_CLAY_SHAPES}.`);
    }
    const data = uniforms.clayShapes.value;
    const color = new Color();
    shapes.forEach((shape, index) => {
        const [qx, qy, qz, qw] = shape.rotation;
        const blend = Math.max(shape.blend, MIN_BLEND);
        const reach = shapeRadius(shape) + blend;
        color.set(shape.color);
        data.set([
            ...shape.position, shape.operation === ClayOperation.CARVE ? -reach : reach,
            -qx, -qy, -qz, qw,
            ...shape.size, blend,
            color.r, color.g, color.b, shape.type,
        ], index * VEC4_PER_SHAPE * 4);
    });
    uniforms.clayShapeCount.value = shapes.length;
}

function rotate([qx, qy, qz, qw], [vx, vy, vz]) {
    const cx = qy * vz - qz * vy + qw * vx;
    const cy = qz * vx - qx * vz + qw * vy;
    const cz = qx * vy - qy * vx + qw * vz;
    return [
        vx + 2 * (qy * cz - qz * cy),
        vy + 2 * (qz * cx - qx * cz),
        vz + 2 * (qx * cy - qy * cx),
    ];
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

function shapeDistance({ type, position, rotation, size }, point) {
    const [qx, qy, qz, qw] = rotation;
    const [x, y, z] = rotate([-qx, -qy, -qz, qw], point.map((value, axis) => value - position[axis]));
    switch (type) {
        case ClayShapeType.SPHERE: {
            const k0 = Math.hypot(x / size[0], y / size[1], z / size[2]);
            const k1 = Math.max(Math.hypot(x / size[0] ** 2, y / size[1] ** 2, z / size[2] ** 2), 1e-8);
            return k0 * (k0 - 1) / k1;
        }
        case ClayShapeType.BOX: {
            const rounding = 0.25 * Math.min(...size);
            const q = [x, y, z].map((value, axis) => Math.abs(value) - size[axis] + rounding);
            return Math.hypot(...q.map((value) => Math.max(value, 0))) + Math.min(Math.max(...q), 0) - rounding;
        }
        case ClayShapeType.CAPSULE:
            return Math.hypot(x, y - clamp(y, -size[1], size[1]), z) - size[0];
        case ClayShapeType.TORUS:
            return Math.hypot(Math.hypot(x, z) - size[0], y) - size[1];
        default:
            throw new Error(`[Clay] Unknown shape type ${type}.`);
    }
}

// The same field as clayField in the GLSL; color is linear RGB.
function evaluateClay(shapes, point) {
    let distance = 1e5;
    let color = [1, 1, 1];
    const shapeColor = new Color();
    for (const shape of shapes) {
        const shapeDist = shapeDistance(shape, point);
        const k = Math.max(shape.blend, MIN_BLEND);
        if (shape.operation === ClayOperation.ADD) {
            const h = clamp(0.5 + 0.5 * (shapeDist - distance) / k, 0, 1);
            distance = shapeDist + (distance - shapeDist) * h - k * h * (1 - h);
            shapeColor.set(shape.color);
            color = [shapeColor.r, shapeColor.g, shapeColor.b].map((value, channel) => value + (color[channel] - value) * h);
        } else {
            const h = clamp(0.5 - 0.5 * (distance + shapeDist) / k, 0, 1);
            distance = distance + (-shapeDist - distance) * h + k * h * (1 - h);
        }
    }
    return { distance, color };
}

function clayNormal(shapes, [x, y, z], h) {
    const sample = (dx, dy, dz) => evaluateClay(shapes, [x + dx, y + dy, z + dz]).distance;
    const normal = [
        sample(h, 0, 0) - sample(-h, 0, 0),
        sample(0, h, 0) - sample(0, -h, 0),
        sample(0, 0, h) - sample(0, 0, -h),
    ];
    const length = Math.hypot(...normal);
    return normal.map((value) => value / length);
}

// Sphere-traces one ray through the clay; direction must be unit length.
// Returns the hit distance, point, and outward normal, or null.
function marchClay(shapes, origin, direction, { maxDistance = 100, tolerance = 1e-4, maxSteps = 256, stepFactor = 0.9 } = {}) {
    let t = 0;
    for (let step = 0; step < maxSteps && t <= maxDistance; step++) {
        const point = origin.map((value, axis) => value + direction[axis] * t);
        const { distance } = evaluateClay(shapes, point);
        if (Math.abs(distance) < tolerance) {
            return { distance: t, point, normal: clayNormal(shapes, point, tolerance) };
        }
        t += Math.abs(distance) * stepFactor;
    }
    return null;
}

// Index of the shape whose own surface is closest to point, or -1 when
// there are no shapes. Carved shapes count, so a carve can be selected by
// tapping the hollow it cut.
function pickShape(shapes, point) {
    let best = -1;
    let bestDistance = Infinity;
    shapes.forEach((shape, index) => {
        const distance = Math.abs(shapeDistance(shape, point));
        if (distance < bestDistance) {
            best = index;
            bestDistance = distance;
        }
    });
    return best;
}

function shapeRadius({ type, size }) {
    switch (type) {
        case ClayShapeType.SPHERE:
            return Math.max(...size);
        case ClayShapeType.BOX:
            return Math.hypot(...size);
        default:
            return size[0] + size[1];
    }
}

// Bounding sphere of the added shapes: carving only removes clay, and a
// smooth union bulges at most blend / 4 past the hard union. Radius 0 means
// there is no clay to trace.
function computeClayBounds(shapes) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    let blend = 0;
    shapes.filter(({ operation }) => operation === ClayOperation.ADD).forEach((shape) => {
        const radius = shapeRadius(shape);
        shape.position.forEach((value, axis) => {
            min[axis] = Math.min(min[axis], value - radius);
            max[axis] = Math.max(max[axis], value + radius);
        });
        blend = Math.max(blend, shape.blend);
    });
    if (min[0] === Infinity) {
        return { center: [0, 0, 0], radius: 0 };
    }
    return {
        center: min.map((value, axis) => (value + max[axis]) / 2),
        radius: Math.hypot(...max.map((value, axis) => value - min[axis])) / 2 + blend / 4,
    };
}

export {
    ClayOperation,
    ClayShapeType,
    computeClayBounds,
    createClayGlsl,
    createClayUniforms,
    evaluateClay,
    marchClay,
    MAX_CLAY_SHAPES,
    pickShape,
    writeClayShapes,
};
