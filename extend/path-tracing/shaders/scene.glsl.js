import { maxLights, maxPathBounces, maxTransparentSteps } from '../Constants.js'
import { Struct } from './struct.glsl.js'
import { Material } from './material.glsl.js'
import { Math } from './math.glsl.js'
import { Spectrum } from './spectrum.glsl.js'
import { Utils } from './utils.glsl.js'
import { Rand } from './rand.glsl.js'
import { Ray } from './ray.glsl.js'
import { Sdf } from './sdf.glsl.js'
import { Hit } from './hit.glsl.js'
import { Brdf } from './brdf.glsl.js'
import { Sample } from './sample.glsl.js'
import { Light } from './light.glsl.js'
import { Surface } from './surface.glsl.js'

const SceneDefines = /* glsl */`
    #define PI 3.1415926535897
    #define TWO_PI 6.283185307179
    #define ONE_OVER_PI      0.31830988618
    #define ONE_OVER_TWO_PI  0.15915494309
    #define INFINITY 1000000.0
    #define EPSILON 0.00001
    // Keep determinant tolerance much smaller than barycentric / distance tolerances:
    // small triangles like FlightHelmet's hoses produce small but still valid det values.
    #define TRIANGLE_DETERMINANT_EPSILON 0.0000001
    #define TRIANGLE_BARYCENTRIC_EPSILON 0.00001
    #define TRIANGLE_DISTANCE_EPSILON 0.00001
    #define AABB_EPSILON 0.00001
    #define RAY_OFFSET_EPSILON 0.0002
    #define MAX_BOUNCES ${maxPathBounces}
    #define MAX_TRANSPARENT_SURFACE_STEPS ${maxTransparentSteps}
    #define MAX_LIGHTS ${maxLights}
`

// Must match createSceneUniforms() in materials/SceneUniforms.js.
const SceneUniforms = /* glsl */`
    uniform int maxBounce;
    uniform int maxTransparentSteps;
    uniform int materialPreset;
    uniform int lightCount;
    uniform int causticPass;
    uniform vec3 sceneBoundsCenter;
    uniform float sceneBoundsRadius;
    uniform sampler2D hdrTexture;
    uniform sampler2D triangleDataTexture;
    uniform highp usampler2D bvhNodeDataTexture;
    uniform sampler2D materialDataTexture;
    uniform sampler2D lightDataTexture;
    uniform highp sampler2DArray sceneAlbedoTextureArray;
    uniform highp sampler2DArray sceneNormalTextureArray;
    uniform highp sampler2DArray sceneMetallicRoughnessTextureArray;
    uniform highp sampler2DArray sceneEmissiveTextureArray;
    uniform float texelsPerTriangle;
    uniform float texelsPerBVHNode;
    uniform float texelsPerMaterial;
    uniform float texelsPerLight;
    uniform vec2 triangleDataTextureSize;
    uniform vec2 bvhNodeDataTextureSize;
    uniform vec2 materialDataTextureSize;
    uniform vec2 lightDataTextureSize;
`

// Per-invocation state: the RNG stream and the wavelength a path picked at
// its first dispersive event (0 until then).
const SceneGlobals = /* glsl */`
    uint seed;
    uint rngDomain;
    uint rngDimensionCounter;
    uint rngBounce;
    float pathWavelength;
`

// Everything that traces the scene, in dependency order. Both the camera
// path fragment shader and the caustic photon vertex shader include it.
// sdfGlsl adds an optional signed distance surface (see sdf.glsl.js).
function createSceneShader({ sdfGlsl = null } = {}) {
    return [
        SceneDefines,
        SceneUniforms,
        SceneGlobals,
        Struct,
        Material,
        Math,
        Spectrum,
        Utils,
        Rand,
        Ray,
        ...(sdfGlsl === null ? [] : [Sdf(sdfGlsl)]),
        Hit,
        Brdf,
        Sample,
        Light,
        Surface,
    ].join('\n')
}

const SceneShader = createSceneShader()

export { createSceneShader, SceneDefines, SceneShader, SceneUniforms };
