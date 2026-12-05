import assert from 'node:assert/strict';
import test from 'node:test';
import {
    Bone,
    BufferGeometry,
    Float32BufferAttribute,
    Mesh,
    MeshPhysicalMaterial,
    MeshStandardMaterial,
    PlaneGeometry,
    Scene,
    Skeleton,
    SkinnedMesh,
    Texture,
    Uint16BufferAttribute,
    Vector3,
} from 'three';

import { gpuSceneLayout } from '../../extend/path-tracing/GpuSceneLayout.js';
import { SceneCompiler } from '../../extend/path-tracing/compiler/SceneCompiler.js';

const material = new MeshStandardMaterial();

function repeat(values, count) {
    return Array.from({ length: count }, () => values).flat();
}

// One triangle in the XY plane whose vertex normals all point along +Z.
function createTriangleGeometry() {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(repeat([0, 0, 1], 3), 3));
    return geometry;
}

function setMorphNormals(geometry, targets, relative) {
    geometry.morphAttributes.normal = targets.map((normal) => new Float32BufferAttribute(repeat(normal, 3), 3));
    geometry.morphTargetsRelative = relative;
}

// A one-triangle scene has a single slot, so its normals are at floats 9-17.
function readCornerNormals(compiledScene) {
    const data = compiledScene.triangle.dataTexture.image.data;
    return [0, 1, 2].map((corner) => new Vector3().fromArray(data, 9 + 3 * corner));
}

function assertNormals(compiledScene, expected) {
    for (const normal of readCornerNormals(compiledScene)) {
        assert.ok(normal.distanceTo(expected) < 1e-6, `${normal.toArray()} != ${expected.toArray()}`);
    }
}

function compileMesh(mesh) {
    const scene = new Scene();
    scene.add(mesh);
    return new SceneCompiler().compile(scene);
}

test('relative morph normals add weighted deltas to the base normal', () => {
    const geometry = createTriangleGeometry();
    setMorphNormals(geometry, [[1, 0, -1], [0, 2, 0]], true);
    const mesh = new Mesh(geometry, material);
    mesh.morphTargetInfluences.splice(0, 2, 0.5, 0.25);

    const compiledScene = compileMesh(mesh);
    assertNormals(compiledScene, new Vector3(0.5, 0.5, 0.5).normalize());
    compiledScene.dispose();
});

test('absolute morph normals blend from the base normal toward each target', () => {
    const geometry = createTriangleGeometry();
    setMorphNormals(geometry, [[1, 0, 0], [0, 1, 0]], false);
    const mesh = new Mesh(geometry, material);
    mesh.morphTargetInfluences.splice(0, 2, 0.5, 0.25);

    // n0 + 0.5 (m0 - n0) + 0.25 (m1 - n0) with n0 = +Z.
    const compiledScene = compileMesh(mesh);
    assertNormals(compiledScene, new Vector3(0.5, 0.25, 0.25).normalize());
    compiledScene.dispose();
});

test('morph normals are applied before skinning', () => {
    const geometry = createTriangleGeometry();
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(repeat([0, 0, 0, 0], 3), 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(repeat([1, 0, 0, 0], 3), 4));
    setMorphNormals(geometry, [[1, 0, -1]], true);

    const bone = new Bone();
    const mesh = new SkinnedMesh(geometry, material);
    mesh.add(bone);
    mesh.bind(new Skeleton([bone]));
    mesh.morphTargetInfluences[0] = 0.5;
    bone.rotation.y = Math.PI / 2;

    // The morphed normal (1, 0, 1) / sqrt(2) turned 90 degrees about +Y.
    // Skinning first would give (3, 0, -1) / sqrt(10) instead.
    const compiledScene = compileMesh(mesh);
    assertNormals(compiledScene, new Vector3(1, 0, -1).normalize());
    compiledScene.dispose();
});

test('dynamic scenes refit and rebuild into the same textures', () => {
    const scene = new Scene();
    const geometry = new PlaneGeometry(1, 1);
    const moving = new Mesh(geometry, material);
    const fixed = new Mesh(geometry, material);
    fixed.position.x = -2;
    scene.add(moving, fixed);

    const compiler = new SceneCompiler();
    const compiledScene = compiler.compile(scene, { dynamic: true });
    const { triangle, bvh } = compiledScene;
    const textures = [triangle.dataTexture, bvh.dataTexture];
    const heights = [triangle.textureHeight, bvh.textureHeight];
    const versions = textures.map((texture) => texture.version);
    const rootBounds = new Float32Array(bvh.dataTexture.image.data.buffer, 0, gpuSceneLayout.bvhNode.stride);
    const triangleData = triangle.dataTexture.image.data;
    const slotMaxX = () => Math.max(...Array.from({ length: 4 }, (_, slot) => (
        Math.max(...[0, 3, 6].map((corner) => triangleData[gpuSceneLayout.triangle.stride * slot + corner]))
    )));

    assert.equal(rootBounds[4], 0.5);
    moving.position.x = 3;
    const refit = compiledScene.updateGeometry({ rebuildThreshold: Infinity });
    assert.equal(refit.rebuilt, false);
    assert.equal(rootBounds[0], -2.5);
    assert.equal(rootBounds[4], 3.5);
    assert.equal(slotMaxX(), 3.5);

    moving.position.x = 5;
    const rebuild = compiledScene.updateGeometry({ alwaysRebuild: true });
    assert.equal(rebuild.rebuilt, true);
    assert.equal(rebuild.refitMs, 0);
    assert.equal(rebuild.sahRatio, 1);
    assert.equal(rootBounds[4], 5.5);
    assert.equal(slotMaxX(), 5.5);

    assert.deepEqual([compiledScene.triangle.dataTexture, compiledScene.bvh.dataTexture], textures);
    assert.deepEqual([compiledScene.triangle.textureHeight, compiledScene.bvh.textureHeight], heights);
    textures.forEach((texture, index) => {
        assert.equal(texture.version, versions[index] + 2);
    });

    const staticScene = compiler.compile(scene);
    assert.throws(() => staticScene.updateGeometry(), /dynamic: true/);

    compiledScene.dispose();
    staticScene.dispose();
    geometry.dispose();
});

// The scene has one material, so its roughness, IOR, and dispersion sit at
// floats 3, 18, and 23 of the material texture.
test('updateMaterials rewrites material factors in place without touching the BVH', () => {
    const glass = new MeshPhysicalMaterial({ transmission: 1, ior: 1.5, roughness: 0 });
    const geometry = createTriangleGeometry();
    const scene = new Scene();
    scene.add(new Mesh(geometry, glass));
    const compiledScene = new SceneCompiler().compile(scene);
    const texture = compiledScene.material.dataTexture;
    const bvhVersion = compiledScene.bvh.dataTexture.version;
    const version = texture.version;

    glass.ior = 2.1;
    glass.roughness = 0.4;
    glass.dispersion = 0.5;
    compiledScene.updateMaterials();

    const data = texture.image.data;
    assert.equal(compiledScene.material.dataTexture, texture);
    assert.ok(texture.version > version);
    assert.equal(compiledScene.bvh.dataTexture.version, bvhVersion);
    assert.ok(Math.abs(data[3] - 0.4) < 1e-6);
    assert.ok(Math.abs(data[18] - 2.1) < 1e-6);
    assert.ok(Math.abs(data[23] - 0.5) < 1e-6);

    glass.map = new Texture();
    assert.throws(() => compiledScene.updateMaterials(), /compile it again/);

    compiledScene.dispose();
    geometry.dispose();
});
