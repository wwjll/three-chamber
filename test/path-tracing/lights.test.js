import assert from 'node:assert/strict';
import test from 'node:test';
import {
    AmbientLight,
    DirectionalLight,
    Mesh,
    MeshStandardMaterial,
    PlaneGeometry,
    PointLight,
    RectAreaLight,
    Scene,
    SpotLight,
} from 'three';

import { gpuSceneLayout } from '../../extend/path-tracing/GpuSceneLayout.js';
import { lightTypes } from '../../extend/path-tracing/Lights.js';
import { SceneCompiler } from '../../extend/path-tracing/compiler/SceneCompiler.js';
import { Common } from '../../extend/path-tracing/shaders/common.glsl.js';
import { Light } from '../../extend/path-tracing/shaders/light.glsl.js';
import { Surface } from '../../extend/path-tracing/shaders/surface.glsl.js';

const stride = gpuSceneLayout.light.stride;

function createRandom(seed) {
    return () => {
        seed |= 0;
        seed = (seed + 0x6D2B79F5) | 0;
        let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

function assertClose(actual, expected, tolerance, message) {
    assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
}

function assertVectorClose(actual, expected, message) {
    expected.forEach((value, index) => assertClose(actual[index], value, 1e-6, `${message}[${index}]`));
}

// A floor keeps the scene non-empty, so the compiler has triangles to encode.
function createScene() {
    const scene = new Scene();
    scene.add(new Mesh(new PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new MeshStandardMaterial()));
    return scene;
}

function compile(scene) {
    scene.updateMatrixWorld(true);
    return new SceneCompiler().compile(scene);
}

function readLight(compiledScene, index) {
    return Array.from(compiledScene.light.dataTexture.image.data.subarray(stride * index, stride * (index + 1)));
}

test('point, spot, directional, and rect lights are encoded in three.js units', () => {
    const scene = createScene();

    const point = new PointLight(0xff8000, 5);
    point.position.set(1, 2, 3);

    const spot = new SpotLight(0xffffff, 40, 0, Math.PI / 6, 0.5);
    spot.position.set(0, 4, 0);
    spot.target.position.set(0, 0, 3);

    const sun = new DirectionalLight(0x8080ff, 3);
    sun.position.set(0, 5, 5);

    const rect = new RectAreaLight(0xffffff, 7, 2, 0.5);
    rect.position.set(0, 3, 0);
    rect.rotation.x = -Math.PI / 2;

    scene.add(point, spot, spot.target, sun, rect, new AmbientLight(0xffffff, 1));
    const compiledScene = compile(scene);
    assert.equal(compiledScene.lightCount, 4);
    assert.equal(compiledScene.stats.lightCount, 4);

    const [pointData, spotData, sunData, rectData] = [0, 1, 2, 3].map((index) => readLight(compiledScene, index));

    assertVectorClose(pointData.slice(0, 4), [1, 2, 3, lightTypes.point], 'point position and type');
    assertVectorClose(pointData.slice(4, 7), point.color.toArray().map((channel) => channel * 5), 'point color times intensity');

    const toTarget = [0, -4, 3].map((component) => component / 5);
    assertVectorClose(spotData.slice(0, 4), [0, 4, 0, lightTypes.spot], 'spot position and type');
    assertVectorClose(spotData.slice(8, 11), toTarget, 'spot direction toward its target');
    assertClose(spotData[11], Math.cos(Math.PI / 6), 1e-6, 'spot outer cosine');
    assertClose(spotData[15], Math.cos((Math.PI / 6) * 0.5), 1e-6, 'spot inner cosine');

    assert.equal(sunData[3], lightTypes.directional);
    assertVectorClose(sunData.slice(8, 11), [0, -Math.SQRT1_2, -Math.SQRT1_2], 'sun direction toward its default target');
    assertVectorClose(sunData.slice(4, 7), sun.color.toArray().map((channel) => channel * 3), 'sun irradiance');

    assertVectorClose(rectData.slice(0, 4), [0, 3, 0, lightTypes.rect], 'rect position and type');
    assertVectorClose(rectData.slice(4, 8), [7, 7, 7, 1], 'rect radiance and area');
    assertVectorClose(rectData.slice(8, 11), [0, -1, 0], 'rect emits along local -Z');
    const halfWidth = rectData.slice(12, 15);
    const halfHeight = rectData.slice(16, 19);
    assertClose(Math.hypot(...halfWidth), 1, 1e-6, 'rect half width');
    assertClose(Math.hypot(...halfHeight), 0.25, 1e-6, 'rect half height');
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    assertClose(dot(halfWidth, halfHeight), 0, 1e-6, 'rect axes are orthogonal');
    assertClose(dot(halfWidth, [0, -1, 0]), 0, 1e-6, 'rect width lies in the light plane');

    assert.ok(compiledScene.bounds.radius > 0);
    compiledScene.dispose();
});

test('a scene without visible lights encodes none, and lights can be left out', () => {
    const scene = createScene();
    const hidden = new PointLight(0xffffff, 1);
    hidden.visible = false;
    scene.add(hidden);
    const compiledScene = compile(scene);
    assert.equal(compiledScene.lightCount, 0);
    compiledScene.dispose();

    scene.add(new PointLight(0xffffff, 1));
    const withoutLights = new SceneCompiler().compile(scene, { lights: false });
    assert.equal(withoutLights.lightCount, 0);
    assert.throws(() => withoutLights.updateLights(), /compiled with lights/);
    withoutLights.dispose();
});

test('non-physical point and spot falloff fails clearly', () => {
    const windowed = createScene();
    windowed.add(new PointLight(0xffffff, 1, 10));
    assert.throws(() => compile(windowed), /decay 2 and distance 0/);

    const linear = createScene();
    linear.add(new SpotLight(0xffffff, 1, 0, Math.PI / 4, 0, 1));
    assert.throws(() => compile(linear), /decay 2 and distance 0/);
});

test('updateLights rewrites the light texture in place', () => {
    const scene = createScene();
    const light = new PointLight(0xffffff, 2);
    scene.add(light);
    const compiledScene = compile(scene);
    const texture = compiledScene.light.dataTexture;
    const version = texture.version;

    light.intensity = 9;
    light.position.set(0, 5, 0);
    compiledScene.updateLights();

    assert.equal(compiledScene.light.dataTexture, texture);
    assert.ok(texture.version > version);
    assertVectorClose(readLight(compiledScene, 0).slice(0, 7), [0, 5, 0, lightTypes.point, 9, 9, 9], 'updated light');

    scene.add(new PointLight(0xffffff, 1));
    assert.throws(() => compiledScene.updateLights(), /compile it again/);
    compiledScene.dispose();
});

// Irradiance below the center of an a x b Lambertian emitter at height h
// (the rectangle form factor summed over its four quadrants).
function rectIrradiance(radiance, width, height, distance) {
    const x = width / (2 * distance);
    const y = height / (2 * distance);
    const sx = Math.sqrt(1 + x * x);
    const sy = Math.sqrt(1 + y * y);
    return 2 * radiance * ((x / sx) * Math.atan(y / sx) + (y / sy) * Math.atan(x / sy));
}

// Mirrors SampleSceneLight, rectLightPdf, intersectRectLight, and the power
// heuristic for a single rect light facing down onto a point at the origin
// with a white Lambertian BSDF, whose PDF is cos / pi.
function estimateRectIrradiance(technique, samples, random) {
    const radiance = 3;
    const width = 1.2;
    const height = 0.6;
    const lightHeight = 0.8;
    const area = width * height;
    const lightPdf = (cosLight, distance) => (distance * distance) / (area * cosLight);
    const powerHeuristic = (pdf, otherPdf) => (pdf * pdf) / (pdf * pdf + otherPdf * otherPdf);
    let sum = 0;

    for (let index = 0; index < samples; index++) {
        if (technique !== 'bsdf') {
            const point = [(2 * random() - 1) * width / 2, lightHeight, (2 * random() - 1) * height / 2];
            const distance = Math.hypot(...point);
            const cosine = lightHeight / distance;
            const pdf = lightPdf(cosine, distance);
            const weight = technique === 'mis' ? powerHeuristic(pdf, cosine / Math.PI) : 1;
            sum += weight * radiance * cosine / pdf;
        }
        if (technique !== 'light') {
            const u1 = random();
            const phi = 2 * Math.PI * random();
            const direction = [Math.sqrt(u1) * Math.cos(phi), Math.sqrt(1 - u1), Math.sqrt(u1) * Math.sin(phi)];
            const distance = lightHeight / direction[1];
            const hitX = direction[0] * distance;
            const hitZ = direction[2] * distance;
            if (Math.abs(hitX) <= width / 2 && Math.abs(hitZ) <= height / 2) {
                const cosine = direction[1];
                const bsdfPdf = cosine / Math.PI;
                const weight = technique === 'mis' ? powerHeuristic(bsdfPdf, lightPdf(cosine, distance)) : 1;
                sum += weight * radiance * cosine / bsdfPdf;
            }
        }
    }
    return { estimate: sum / samples, expected: rectIrradiance(radiance, width, height, lightHeight) };
}

test('light sampling, BSDF sampling, and their MIS all reach the analytic rect irradiance', () => {
    for (const technique of ['light', 'bsdf', 'mis']) {
        const { estimate, expected } = estimateRectIrradiance(technique, 400000, createRandom(17));
        assertClose(estimate, expected, expected * 0.01, technique);
    }
    assert.match(Light, /return squared \/ \(squared \+ otherPdf \* otherPdf\);/);
    assert.match(Light, /return distance \* distance \/ \(light\.area \* cosLight \* float\(lightCount\)\);/);
    assert.match(Common, /misWeight = powerHeuristic\(lightSample\.pdf, bsdfPdf\);/);
    assert.match(Light, /weight = powerHeuristic\(state\.bsdfPdf, lightPdf\);/);
});

function fresnelDielectric(cosThetaI, relativeIor) {
    const sinThetaTSquared = relativeIor * relativeIor * (1 - cosThetaI * cosThetaI);
    if (sinThetaTSquared >= 1) {
        return 1;
    }
    const cosThetaT = Math.sqrt(1 - sinThetaTSquared);
    const perpendicular = (relativeIor * cosThetaI - cosThetaT) / (relativeIor * cosThetaI + cosThetaT);
    const parallel = (cosThetaI - relativeIor * cosThetaT) / (cosThetaI + relativeIor * cosThetaT);
    return 0.5 * (perpendicular * perpendicular + parallel * parallel);
}

test('a shadow ray through thin glass passes the mean weight of the sampled thin transmission', () => {
    const transmission = 0.9;
    const ior = 1.5;
    const baseColor = [0.9, 0.95, 1];
    const cosine = 0.6;
    const reflectance = fresnelDielectric(cosine, 1 / ior);
    const random = createRandom(5);
    const samples = 200000;
    const sum = [0, 0, 0];

    // SampleBSDF picks the dielectric lobe with the transmission weight,
    // then SampleDielectricBSDF transmits a thin wall with 1 - F and the
    // weight baseColor; the direction stays the same.
    for (let index = 0; index < samples; index++) {
        if (random() < transmission && random() >= reflectance) {
            baseColor.forEach((channel, component) => {
                sum[component] += channel;
            });
        }
    }

    baseColor.forEach((channel, component) => {
        const expected = transmission * (1 - reflectance) * channel;
        assertClose(sum[component] / samples, expected, 0.005, `channel ${component}`);
    });
    assert.match(Surface, /transmittance \*= surfaceTransmission \* \(1\.0 - reflectance\) \* surfaceBaseColor;/);
});
