import { Color, Vector3 } from 'three';

// Uniforms declared by Sdf in shaders/sdf.glsl.js. PathTracer owns one set
// and shares the objects with the caustic pass.
function createSdfUniforms() {
    return {
        sdfBoundsCenter: { value: new Vector3() },
        sdfBoundsRadius: { value: 0 },
        sdfCameraPosition: { value: new Vector3() },
        sdfPixelAngle: { value: 0 },
        sdfMinHit: { value: 1e-4 },
        sdfMaxSteps: { value: 192 },
        sdfStepFactor: { value: 0.9 },
        sdfColor: { value: new Color(1, 1, 1) },
        sdfRoughness: { value: 0.5 },
        sdfMetallic: { value: 0 },
        sdfEmissive: { value: new Color(0, 0, 0) },
    };
}

const requiredFunctions = [
    { name: 'sdfMap', pattern: /\bfloat\s+sdfMap\s*\(\s*vec3\b/ },
    { name: 'sdfAlbedo', pattern: /\bvec3\s+sdfAlbedo\s*\(\s*vec3\b/ },
];

function validateSdf(glsl) {
    const missing = requiredFunctions.filter(({ pattern }) => !pattern.test(glsl)).map(({ name }) => name);
    if (missing.length > 0) {
        throw new Error(`[PathTracing] SDF GLSL must define float sdfMap(vec3 p) and vec3 sdfAlbedo(vec3 p); missing ${missing.join(', ')}.`);
    }
}

// Copies the same fields the scene encoder takes from triangle materials.
// SDF surfaces are opaque, so transmission and alpha are not copied.
function writeSdfMaterial(uniforms, material) {
    uniforms.sdfColor.value.copy(material.color);
    uniforms.sdfRoughness.value = material.roughness;
    uniforms.sdfMetallic.value = material.metalness;
    uniforms.sdfEmissive.value.copy(material.emissive).multiplyScalar(material.emissiveIntensity);
}

export { createSdfUniforms, validateSdf, writeSdfMaterial };
