import assert from 'node:assert/strict';
import test from 'node:test';
import { Color, MeshStandardMaterial } from 'three';

import { createSdfUniforms, validateSdf, writeSdfMaterial } from '../../extend/path-tracing/Sdf.js';
import { createSceneShader, SceneShader } from '../../extend/path-tracing/shaders/scene.glsl.js';

const sdfGlsl = /* glsl */`
    float sdfMap(vec3 p) { return length(p) - 1.0; }
    vec3 sdfAlbedo(vec3 p) { return vec3(1.0); }
`;

test('the default scene shader has no SDF surface', () => {
    assert.equal(createSceneShader(), SceneShader);
    assert.ok(!SceneShader.includes('#define PATH_TRACING_SDF'));
    assert.ok(!SceneShader.includes('void hitSdf('));
});

test('the SDF variant defines the surface before hitScene uses it', () => {
    const shader = createSceneShader({ sdfGlsl });
    const define = shader.indexOf('#define PATH_TRACING_SDF');
    const map = shader.indexOf('float sdfMap(vec3 p)');
    const hitSdf = shader.indexOf('void hitSdf(');
    const hitScene = shader.indexOf('RayHit hitScene(Ray ray)');
    assert.ok(define >= 0 && define < map && map < hitSdf && hitSdf < hitScene);
    assert.ok(shader.indexOf('RayHit createHit()') < hitSdf);
});

test('SDF GLSL must define sdfMap and sdfAlbedo', () => {
    assert.doesNotThrow(() => validateSdf(sdfGlsl));
    assert.throws(() => validateSdf('float sdfMap(vec3 p) { return 0.0; }'), /missing sdfAlbedo/);
    assert.throws(() => validateSdf('vec3 sdfAlbedo(vec3 p) { return p; }'), /missing sdfMap/);
});

test('the SDF material takes the fields triangle materials take', () => {
    const uniforms = createSdfUniforms();
    writeSdfMaterial(uniforms, new MeshStandardMaterial({
        color: new Color(0.2, 0.4, 0.6),
        roughness: 0.3,
        metalness: 0.7,
        emissive: new Color(1, 0.5, 0),
        emissiveIntensity: 2,
    }));
    assert.deepEqual(uniforms.sdfColor.value.toArray(), [0.2, 0.4, 0.6]);
    assert.equal(uniforms.sdfRoughness.value, 0.3);
    assert.equal(uniforms.sdfMetallic.value, 0.7);
    assert.deepEqual(uniforms.sdfEmissive.value.toArray(), [2, 1, 0]);
});
