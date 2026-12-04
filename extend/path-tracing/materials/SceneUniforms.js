import { Vector2, Vector3 } from 'three';

// Uniforms declared by SceneUniforms in shaders/scene.glsl.js. The caustic
// pass shares these objects with the camera path material, so assigning a
// scene to one updates both.
function createSceneUniforms() {
    return {
        maxBounce: { value: 1 },
        maxTransparentSteps: { value: 2 },
        materialPreset: { value: 0 },
        lightCount: { value: 0 },
        causticPass: { value: 0 },
        sceneBoundsCenter: { value: new Vector3() },
        sceneBoundsRadius: { value: 1 },
        hdrTexture: { value: null },
        triangleDataTexture: { value: null },
        bvhNodeDataTexture: { value: null },
        materialDataTexture: { value: null },
        lightDataTexture: { value: null },
        sceneAlbedoTextureArray: { value: null },
        sceneNormalTextureArray: { value: null },
        sceneMetallicRoughnessTextureArray: { value: null },
        sceneEmissiveTextureArray: { value: null },
        texelsPerTriangle: { value: 0 },
        texelsPerBVHNode: { value: 0 },
        texelsPerMaterial: { value: 0 },
        texelsPerLight: { value: 0 },
        triangleDataTextureSize: { value: new Vector2(1, 1) },
        bvhNodeDataTextureSize: { value: new Vector2(1, 1) },
        materialDataTextureSize: { value: new Vector2(1, 1) },
        lightDataTextureSize: { value: new Vector2(1, 1) },
    };
}

const sceneUniformNames = Object.freeze(Object.keys(createSceneUniforms()));

function pickSceneUniforms(uniforms) {
    return Object.fromEntries(sceneUniformNames.map((name) => [name, uniforms[name]]));
}

export { createSceneUniforms, pickSceneUniforms, sceneUniformNames };
