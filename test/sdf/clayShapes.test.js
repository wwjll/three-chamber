import assert from 'node:assert/strict';
import test from 'node:test';
import { Color } from 'three';

import {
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
} from '../../extend/sdf/ClayShapes.js';

const IDENTITY = [0, 0, 0, 1];

function sphere(position, radius, { blend = 0.2, color = '#ffffff', operation = ClayOperation.ADD } = {}) {
    return { type: ClayShapeType.SPHERE, operation, position, rotation: IDENTITY, size: [radius, radius, radius], blend, color };
}

const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≉ ${expected}`);

test('a single sphere gives its exact distance', () => {
    const shapes = [sphere([1, 0, 0], 0.5)];
    close(evaluateClay(shapes, [3, 0, 0]).distance, 1.5);
    close(evaluateClay(shapes, [1, 0.25, 0]).distance, -0.25);
});

test('smooth union stays below the hard union and matches it far from seams', () => {
    const k = 0.3;
    const shapes = [sphere([-0.6, 0, 0], 0.5, { blend: k }), sphere([0.6, 0, 0], 0.5, { blend: k })];
    for (const point of [[0, 0, 0], [0, 0.4, 0], [-0.6, 0.8, 0], [2, 0, 0]]) {
        const a = Math.hypot(point[0] + 0.6, point[1], point[2]) - 0.5;
        const b = Math.hypot(point[0] - 0.6, point[1], point[2]) - 0.5;
        const { distance } = evaluateClay(shapes, point);
        assert.ok(distance <= Math.min(a, b) + 1e-9);
        if (Math.abs(a - b) >= k) {
            close(distance, Math.min(a, b));
        }
    }
    // At the midpoint the two distances are equal, so the blend digs k / 4.
    close(evaluateClay(shapes, [0, 0, 0]).distance, 0.1 - k / 4);
});

test('a vanishing blend approaches the hard union', () => {
    const shapes = [sphere([-0.6, 0, 0], 0.5, { blend: 0 }), sphere([0.6, 0, 0], 0.5, { blend: 0 })];
    close(evaluateClay(shapes, [0, 0, 0]).distance, 0.1, 1e-4);
});

test('a carve hollows the clay inside the carving shape', () => {
    const shapes = [sphere([0, 0, 0], 1), sphere([0, 1, 0], 0.5, { operation: ClayOperation.CARVE, blend: 0.05 })];
    assert.ok(evaluateClay(shapes, [0, 0.9, 0]).distance > 0);
    assert.ok(evaluateClay(shapes, [0, -0.5, 0]).distance < 0);
    evaluateClay(shapes, [0, -0.5, 0]).color.forEach((value) => close(value, 1));
});

test('colors blend with the same weight as the distance', () => {
    const red = new Color('#ff0000');
    const blue = new Color('#0000ff');
    const shapes = [
        sphere([-1, 0, 0], 0.5, { color: '#ff0000', blend: 0.4 }),
        sphere([1, 0, 0], 0.5, { color: '#0000ff', blend: 0.4 }),
    ];
    const near = evaluateClay(shapes, [-1, 0.5, 0]).color;
    near.forEach((value, channel) => close(value, red.toArray()[channel]));
    const middle = evaluateClay(shapes, [0, 0, 0]).color;
    middle.forEach((value, channel) => close(value, (red.toArray()[channel] + blue.toArray()[channel]) / 2));
});

test('box rotation turns its extents', () => {
    const quarterTurnZ = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    const box = { type: ClayShapeType.BOX, operation: ClayOperation.ADD, position: [0, 0, 0], rotation: quarterTurnZ, size: [1, 0.2, 0.2], blend: 0, color: '#fff' };
    // The long axis now lies along Y.
    close(evaluateClay([box], [0, 1.5, 0]).distance, 0.5, 1e-3);
    close(evaluateClay([box], [1.5, 0, 0]).distance, 1.3, 1e-3);
});

test('capsule and torus distances', () => {
    const capsule = { type: ClayShapeType.CAPSULE, operation: ClayOperation.ADD, position: [0, 0, 0], rotation: IDENTITY, size: [0.2, 0.5, 0], blend: 0, color: '#fff' };
    close(evaluateClay([capsule], [0, 1, 0]).distance, 0.3, 1e-3);
    close(evaluateClay([capsule], [1, 0.3, 0]).distance, 0.8, 1e-3);
    const torus = { type: ClayShapeType.TORUS, operation: ClayOperation.ADD, position: [0, 0, 0], rotation: IDENTITY, size: [1, 0.25, 0], blend: 0, color: '#fff' };
    close(evaluateClay([torus], [0, 0, 0]).distance, 0.75, 1e-3);
    close(evaluateClay([torus], [0, 0, 1]).distance, -0.25, 1e-3);
});

test('shapes pack into four vec4 each', () => {
    const uniforms = createClayUniforms();
    const shape = { ...sphere([1, 2, 3], 0.5, { color: '#ffffff', blend: 0.1, operation: ClayOperation.CARVE }), rotation: [0.5, 0.5, 0.5, 0.5] };
    writeClayShapes([sphere([0, 0, 0], 1), shape], uniforms);
    assert.equal(uniforms.clayShapeCount.value, 2);
    // The reach is the bounding radius plus the blend, negative for a carve.
    close(uniforms.clayShapes.value[3], 1.2, 1e-6);
    assert.deepEqual([...uniforms.clayShapes.value.subarray(16, 32)].map((value) => Math.round(value * 1e6) / 1e6), [
        1, 2, 3, -0.6,
        -0.5, -0.5, -0.5, 0.5,
        0.5, 0.5, 0.5, 0.1,
        1, 1, 1, ClayShapeType.SPHERE,
    ]);
    assert.match(createClayGlsl(), new RegExp(`MAX_CLAY_SHAPES ${MAX_CLAY_SHAPES}`));
});

// The shader skips a shape when the point is beyond its reach, offset by the
// field so far; including the shape there must leave the field unchanged.
test('a shape beyond its reach leaves the field unchanged', () => {
    const uniforms = createClayUniforms();
    const base = [sphere([0, 0.4, 0], 0.4, { blend: 0.1 })];
    const candidates = [
        { type: ClayShapeType.BOX, operation: ClayOperation.ADD, position: [0.7, 0.3, 0], rotation: [0, 0.3826834, 0, 0.9238795], size: [0.2, 0.3, 0.1], blend: 0.15, color: '#ff0000' },
        { type: ClayShapeType.CAPSULE, operation: ClayOperation.CARVE, position: [-0.3, 0.6, 0.2], rotation: [0.3826834, 0, 0, 0.9238795], size: [0.1, 0.25, 0], blend: 0.05, color: '#00ff00' },
        { type: ClayShapeType.TORUS, operation: ClayOperation.ADD, position: [0, 0.9, 0], rotation: IDENTITY, size: [0.3, 0.08, 0], blend: 0.2, color: '#0000ff' },
    ];
    let checked = 0;
    for (const candidate of candidates) {
        writeClayShapes([candidate], uniforms);
        const reach = Math.abs(uniforms.clayShapes.value[3]);
        const carve = candidate.operation === ClayOperation.CARVE;
        for (let index = 0; index < 2000; index++) {
            const point = [Math.sin(index * 12.9898) * 1.5, Math.sin(index * 78.233) * 1.5 + 0.5, Math.sin(index * 37.719) * 1.5];
            const before = evaluateClay(base, point);
            const offset = Math.hypot(...point.map((value, axis) => value - candidate.position[axis]));
            if (offset < reach + (carve ? -before.distance : before.distance)) {
                continue;
            }
            const after = evaluateClay([...base, candidate], point);
            close(after.distance, before.distance, 1e-9);
            after.color.forEach((value, channel) => close(value, before.color[channel], 1e-9));
            checked++;
        }
    }
    assert.ok(checked > 1000);
});

test('too many shapes fail clearly', () => {
    const shapes = Array.from({ length: MAX_CLAY_SHAPES + 1 }, (_, index) => sphere([index, 0, 0], 0.1));
    assert.throws(() => writeClayShapes(shapes, createClayUniforms()), /exceed the limit/);
});

test('bounds contain the blended surface and ignore carves', () => {
    const shapes = [
        sphere([-0.5, 0.2, 0], 0.4, { blend: 0.3 }),
        { type: ClayShapeType.TORUS, operation: ClayOperation.ADD, position: [0.6, 0, 0.1], rotation: [0.3, 0, 0, Math.sqrt(1 - 0.09)], size: [0.4, 0.1, 0], blend: 0.3, color: '#fff' },
        sphere([5, 5, 5], 1, { operation: ClayOperation.CARVE }),
    ];
    const { center, radius } = computeClayBounds(shapes);
    assert.ok(radius < 2);
    for (let index = 0; index < 400; index++) {
        const theta = Math.acos(1 - 2 * ((index + 0.5) / 400));
        const phi = index * 2.399963;
        const direction = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
        const outside = center.map((value, axis) => value + direction[axis] * radius);
        assert.ok(evaluateClay(shapes, outside).distance > 0);
    }
    assert.deepEqual(computeClayBounds([]), { center: [0, 0, 0], radius: 0 });
});

test('marching hits the front of the clay and misses beside it', () => {
    const shapes = [sphere([0, 0, 0], 1)];
    const hit = marchClay(shapes, [0, 0, 5], [0, 0, -1]);
    close(hit.distance, 4, 1e-3);
    hit.normal.forEach((value, axis) => close(value, [0, 0, 1][axis], 1e-3));
    assert.equal(marchClay(shapes, [0, 2, 5], [0, 0, -1], { maxDistance: 10 }), null);
});

test('picking returns the shape whose own surface is nearest', () => {
    const shapes = [sphere([-1, 0, 0], 0.5), sphere([1, 0, 0], 0.5), sphere([1, 0.5, 0], 0.2, { operation: ClayOperation.CARVE })];
    assert.equal(pickShape(shapes, [-1.5, 0, 0]), 0);
    assert.equal(pickShape(shapes, [1.5, 0, 0]), 1);
    assert.equal(pickShape(shapes, [1, 0.3, 0]), 2);
    assert.equal(pickShape([], [0, 0, 0]), -1);
});
