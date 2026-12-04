import assert from 'node:assert/strict';
import test from 'node:test';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';

import { getCameraPixelArea } from '../../extend/path-tracing/Caustics.js';
import { PhotonSplatMaterial } from '../../extend/path-tracing/materials/CausticMaterial.js';
import { createSceneUniforms } from '../../extend/path-tracing/materials/SceneUniforms.js';

function createRandom(seed) {
    return () => {
        seed |= 0;
        seed = (seed + 0x6D2B79F5) | 0;
        let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

// Mirrors EmitPhoton for a point light and splatPhoton for a Lambertian
// floor, without the delta event requirement, so the splatted image must
// equal the direct lighting rho / pi * I * cos / d^2 in every pixel.
test('photon splats are normalized to pixel radiance', () => {
    const width = 16;
    const height = 12;
    const camera = new PerspectiveCamera(40, width / height, 0.1, 10);
    camera.position.set(0.3, 1.6, 2);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const forward = camera.getWorldDirection(new Vector3());
    const pixelArea = getCameraPixelArea(camera, width, height);

    const albedo = 0.6;
    const intensity = 4;
    const lightPosition = new Vector3(0.2, 1, -0.1);
    const photonCount = 3000000;
    const power = intensity * 4 * Math.PI;
    const image = new Float64Array(width * height);
    const random = createRandom(23);
    const hit = new Vector3();
    const projected = new Vector3();

    for (let photon = 0; photon < photonCount; photon++) {
        const cosTheta = 1 - 2 * random();
        const sinTheta = Math.sqrt(1 - cosTheta * cosTheta);
        const phi = 2 * Math.PI * random();
        const direction = new Vector3(sinTheta * Math.cos(phi), cosTheta, sinTheta * Math.sin(phi));
        if (direction.y >= 0) {
            continue;
        }
        hit.copy(lightPosition).addScaledVector(direction, -lightPosition.y / direction.y);

        const toCamera = camera.position.clone().sub(hit);
        const cameraDistance = toCamera.length();
        toCamera.divideScalar(cameraDistance);
        const cosCamera = toCamera.y;
        const cosView = -toCamera.dot(forward);
        projected.copy(hit).project(camera);
        const x = Math.floor((projected.x + 1) / 2 * width);
        const y = Math.floor((projected.y + 1) / 2 * height);
        if (x < 0 || x >= width || y < 0 || y >= height) {
            continue;
        }
        image[y * width + x] += power * (albedo / Math.PI) * cosCamera
            / (pixelArea * cosView ** 3 * cameraDistance ** 2 * photonCount);
    }

    // Pixels see noise and the variation of the lighting across their
    // footprint; the mean ratio must still be one.
    const ratios = [];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const ndc = new Vector3((x + 0.5) / width * 2 - 1, (y + 0.5) / height * 2 - 1, 0.5).unproject(camera);
            const ray = ndc.sub(camera.position).normalize();
            if (ray.y >= 0) {
                continue;
            }
            hit.copy(camera.position).addScaledVector(ray, -camera.position.y / ray.y);
            const toLight = lightPosition.clone().sub(hit);
            const distanceSquared = toLight.lengthSq();
            const expected = (albedo / Math.PI) * intensity * (toLight.y / Math.sqrt(distanceSquared)) / distanceSquared;
            const actual = image[y * width + x];
            assert.ok(Math.abs(actual - expected) < expected * 0.15, `pixel ${x},${y}: ${actual} vs ${expected}`);
            ratios.push(actual / expected);
        }
    }
    assert.ok(ratios.length > width * height / 2);
    const meanRatio = ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length;
    assert.ok(Math.abs(meanRatio - 1) < 0.01, `mean ratio ${meanRatio}`);
});

test('the pixel area needs a perspective camera', () => {
    const camera = new PerspectiveCamera(90, 1, 0.1, 10);
    assert.ok(Math.abs(getCameraPixelArea(camera, 2, 2) - 1) < 1e-12);
    assert.throws(() => getCameraPixelArea(new OrthographicCamera(), 2, 2), /PerspectiveCamera/);
});

test('the photon pass shares scene uniforms and traces with adjoint transport', () => {
    const sceneUniforms = createSceneUniforms();
    const material = new PhotonSplatMaterial(sceneUniforms);
    assert.equal(material.uniforms.triangleDataTexture, sceneUniforms.triangleDataTexture);
    assert.match(material.vertexShader, /#define ADJOINT_TRANSPORT[\s\S]*BSDFSample SampleDielectricBSDF/);
    assert.match(material.vertexShader, /if\(hadDelta\) \{\s*splatPhoton/);
    material.dispose();
});
