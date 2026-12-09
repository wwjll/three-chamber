import { AdditiveBlending, GLSL3, Matrix4, RawShaderMaterial, ShaderMaterial, Vector3 } from 'three';

import { SceneShader } from '../shaders/scene.glsl.js'

// Traces one photon per vertex from a uniformly chosen light and splats it
// into the camera image where it first reaches a non-delta surface after at
// least one delta event (see
// docs/decisions/2026-12-03-analytic-lights-and-caustics.md). Camera paths
// skip exactly these light paths while the pass is on.
const createPhotonVertexShader = (sceneShader) => /* glsl */`
    precision highp float;
    precision highp int;
    precision highp sampler2D;
    precision highp usampler2D;
    precision highp sampler2DArray;

    #define ADJOINT_TRANSPORT

    uniform float causticPassIndex;
    uniform float photonGridSize;
    uniform float photonCount;
    uniform mat4 causticViewProjection;
    uniform vec3 causticCameraPosition;
    uniform vec3 causticCameraForward;
    uniform float causticPixelArea;

    out vec3 photonValue;

    ${sceneShader}

    void dropPhoton() {
        photonValue = vec3(0.0);
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    }

    // Radiance the photon adds to the pixel that sees position: the flux it
    // carries, scattered toward the camera, over the pixel's solid angle
    // converted to surface area. The shading-normal ratio turns the
    // geometric-normal flux density into the cosine the camera path uses.
    // Returns false when the camera cannot see the point from this side.
    bool splatPhoton(RayHit hit, vec3 surfaceNormal, vec3 tangent, vec3 bitangent, vec3 power) {
        vec3 toCamera = causticCameraPosition - hit.position;
        float cameraDistance = length(toCamera);
        toCamera /= cameraDistance;
        vec3 incoming = -hit.rayDirec;
        float cosCameraGeometric = dot(toCamera, hit.geometricNormal);
        float cosIncomingShading = dot(incoming, surfaceNormal);
        float cosIncomingGeometric = dot(incoming, hit.geometricNormal);
        float cosView = -dot(toCamera, causticCameraForward);
        vec4 clip = causticViewProjection * vec4(hit.position, 1.0);
        if(cosCameraGeometric <= 0.0 || cosIncomingShading <= 0.0 || cosIncomingGeometric <= 0.0 || cosView <= 0.0 || clip.w <= 0.0) {
            return false;
        }

        vec3 bsdf = BSDFEvaluate(toCamera, surfaceNormal, incoming, tangent, bitangent, hit.material);
        vec3 visibility = traceShadow(
            spawnRayOrigin(hit.position, hit.geometricNormal, toCamera),
            toCamera,
            cameraDistance,
            true
        );
        photonValue = power * bsdf * cosCameraGeometric * (cosIncomingShading / cosIncomingGeometric) * visibility
            / (causticPixelArea * cosView * cosView * cosView * cameraDistance * cameraDistance * photonCount);
        if(!isFiniteVec3(photonValue)) {
            return false;
        }
        gl_Position = vec4(clip.xy, 0.0, clip.w);
        return true;
    }

    void main() {
        gl_PointSize = 1.0;
        dropPhoton();

        uint grid = uint(photonGridSize);
        uint photon = uint(gl_VertexID);
        seed = updateSeed(uvec2(photon % grid, photon / grid), causticPassIndex);
        pathWavelength = 0.0;
        setRandomBounce(uint(0));

        vec3 power;
        Ray ray = EmitPhoton(power);
        bool hadDelta = false;

        for(int depth = 0; depth < MAX_BOUNCES; depth++) {
            if(depth >= maxBounce) {
                break;
            }
            setRandomBounce(uint(depth + 1));

            vec3 surfaceFilter = vec3(1.0);
            RayHit hit = traceScene(ray, surfaceFilter);
            if(!hit.isHit) {
                return;
            }
            power *= surfaceFilter;
            if(hit.isInside && hit.material.transmission > 0.0 && hit.material.thickness > 0.0) {
                power *= exp(-hit.material.absorption * hit.distance);
            }

            vec3 surfaceNormal = hit.normal;
            vec3 tangent = hit.tangent;
            vec3 bitangent = hit.bitangent;
            if(hit.material.doubleSided > 0.5) {
                surfaceNormal = hit.geometricNormal;
                getTangent(surfaceNormal, tangent, bitangent);
            }

            // The same lobe choice as SampleBSDF: the blend weight cancels,
            // so the opaque splat uses the opaque BSDF unscaled.
            beginRandomDomain(RNG_DOMAIN_TRANSMISSION);
            if(rand() >= dielectricLobeWeight(hit.material)) {
                // Without a delta event this is direct light, which next
                // event estimation already counts.
                if(hadDelta) {
                    splatPhoton(hit, surfaceNormal, tangent, bitangent, power);
                }
                return;
            }

            BSDFSample bsdfSample = SampleDielectricBSDF(-hit.rayDirec, surfaceNormal, hit.material, hit.isInside);
            bool transmitted = (bsdfSample.flags & BSDF_EVENT_TRANSMISSION) != uint(0);
            float exitCosine = dot(bsdfSample.direction, hit.geometricNormal);
            if(!bsdfSample.valid || (transmitted ? exitCosine >= 0.0 : exitCosine <= 0.0)) {
                return;
            }
            // A thin wall keeps the direction, and shadow rays already pass
            // it, so crossing one is not a caustic event.
            hadDelta = hadDelta || !(transmitted && hit.material.thickness <= 0.0);
            power *= bsdfSample.weight;
            if(maxComponent(power) <= 0.0) {
                return;
            }
            ray = Ray(spawnRayOrigin(hit.position, hit.geometricNormal, bsdfSample.direction), bsdfSample.direction);
        }
    }
`

const photonFragmentShader = /* glsl */`
    precision highp float;

    in vec3 photonValue;
    out highp vec4 pc_fragColor;

    void main() {
        pc_fragColor = vec4(photonValue, 1.0);
    }
`

// sceneUniforms are the camera material's scene uniform objects, shared so
// the pass always traces the scene the tracer currently shows. sceneShader
// must be the one the camera material was built from, and sceneUniforms
// must hold every uniform it declares.
class PhotonSplatMaterial extends RawShaderMaterial {
    constructor(sceneUniforms, sceneShader = SceneShader) {
        super({
            glslVersion: GLSL3,
            blending: AdditiveBlending,
            transparent: true,
            depthTest: false,
            depthWrite: false,
            uniforms: {
                ...sceneUniforms,
                causticPassIndex: { value: 0 },
                photonGridSize: { value: 1 },
                photonCount: { value: 1 },
                causticViewProjection: { value: new Matrix4() },
                causticCameraPosition: { value: new Vector3() },
                causticCameraForward: { value: new Vector3() },
                causticPixelArea: { value: 1 },
            },
            vertexShader: createPhotonVertexShader(sceneShader),
            fragmentShader: photonFragmentShader,
        });
    }
}

// Running mean of the per-pass caustic images: passWeight is 1 / (n + 1)
// for the n-th pass.
class CausticAccumulateMaterial extends ShaderMaterial {
    constructor() {
        super({
            depthTest: false,
            depthWrite: false,
            uniforms: {
                accumulatedTexture: { value: null },
                passTexture: { value: null },
                passWeight: { value: 1 },
            },
            vertexShader: /* glsl */`
                void main() {
                    gl_Position = vec4(position, 1.0);
                }
            `,
            fragmentShader: /* glsl */`
                uniform sampler2D accumulatedTexture;
                uniform sampler2D passTexture;
                uniform float passWeight;

                void main() {
                    ivec2 pixel = ivec2(gl_FragCoord.xy);
                    vec3 accumulated = texelFetch(accumulatedTexture, pixel, 0).rgb;
                    vec3 passRadiance = texelFetch(passTexture, pixel, 0).rgb;
                    pc_fragColor = vec4(mix(accumulated, passRadiance, passWeight), 1.0);
                }
            `,
        });
    }
}

export { CausticAccumulateMaterial, PhotonSplatMaterial };
