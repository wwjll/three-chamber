import {
    Color,
    DepthTexture,
    FrontSide,
    NearestFilter,
    ShaderMaterial,
    UnsignedIntType,
    Vector2,
    WebGLRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// The three.js chunks apply instancing, morph targets and skinning, so
// animated meshes write their deformed normals and depth.
const geometryVertex = /* glsl */`
    #include <common>
    #include <batching_pars_vertex>
    #include <morphtarget_pars_vertex>
    #include <skinning_pars_vertex>
    varying vec3 viewNormal;
    #ifdef ALPHA_MASK
    varying vec2 maskUv;
    #endif

    void main() {
        #include <batching_vertex>
        #include <beginnormal_vertex>
        #include <morphinstance_vertex>
        #include <morphnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>
        viewNormal = transformedNormal;
        #ifdef ALPHA_MASK
        maskUv = uv;
        #endif
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
    }
`;

const geometryFragment = /* glsl */`
    uniform float part;
    uniform sampler2D alphaMap;
    uniform float alphaTest;
    varying vec3 viewNormal;
    #ifdef ALPHA_MASK
    varying vec2 maskUv;
    #endif

    void main() {
        #ifdef ALPHA_MASK
        if (texture2D(alphaMap, maskUv).a < alphaTest) discard;
        #endif
        vec3 normal = normalize(viewNormal);
        #ifdef DOUBLE_SIDED
        normal *= gl_FrontFacing ? 1.0 : -1.0;
        #endif
        gl_FragColor = vec4(normal * 0.5 + 0.5, part);
    }
`;

const compositeFragment = /* glsl */`
    uniform sampler2D geometryBuffer;
    uniform sampler2D depthBuffer;
    uniform vec2 size;
    uniform float pixelRatio;
    uniform float nearPlane;
    uniform float farPlane;
    uniform float width;
    uniform float intensity;
    uniform int style;
    varying vec2 screenUv;

    float viewDepth(float depth) {
        return nearPlane * farPlane / (farPlane - depth * (farPlane - nearPlane));
    }

    float hash(vec2 point) {
        return fract(sin(dot(point, vec2(127.1, 311.7))) * 43758.5453);
    }

    void main() {
        vec2 pixel = gl_FragCoord.xy / pixelRatio;
        float depth = texture2D(depthBuffer, screenUv).r;
        vec4 surface = texture2D(geometryBuffer, screenUv);
        float subject = step(0.001, surface.a);
        float distance = viewDepth(depth);
        vec3 normal = normalize(surface.rgb * 2.0 - 1.0);
        float rim = 0.0;
        float fold = 0.0;
        float seam = 0.0;
        float contact = 0.0;
        float jitter = style == 6 ? mix(0.65, 1.25, hash(floor(pixel / 3.0))) : 1.0;
        float radius = max(1.0, width * jitter * pixelRatio);

        for (int index = 0; index < 8; index++) {
            float angle = float(index) * 0.78539816;
            vec2 direction = vec2(cos(angle), sin(angle));
            vec2 offset = direction / size;
            vec2 adjacent = screenUv + offset * radius;
            float neighborDepth = texture2D(depthBuffer, adjacent).r;
            vec4 neighbor = texture2D(geometryBuffer, adjacent);
            float neighborSubject = step(0.001, neighbor.a);
            float separation = abs(viewDepth(neighborDepth) - distance) / distance;

            rim = max(rim, abs(subject - neighborSubject));
            if (subject * neighborSubject > 0.5) {
                vec3 neighborNormal = normalize(neighbor.rgb * 2.0 - 1.0);
                rim = max(rim, smoothstep(0.023, 0.048, separation));
                fold = max(fold, smoothstep(0.05, 0.17, 1.0 - dot(normal, neighborNormal)));
                seam = max(seam, step(0.5 / 255.0, abs(surface.a - neighbor.a)));
            }

            vec2 wider = screenUv + offset * 12.0 * pixelRatio;
            float closer = (distance - viewDepth(texture2D(depthBuffer, wider).r)) / distance;
            float occluder = step(0.001, texture2D(geometryBuffer, wider).a);
            contact += occluder * smoothstep(0.001, 0.01, closer) * (1.0 - smoothstep(0.045, 0.12, closer));
        }

        contact *= 0.125 * (1.0 - step(1.0, depth));
        float light = clamp(dot(normal, normalize(vec3(-0.42, 0.68, 0.6))) * 0.5 + 0.5, 0.0, 1.0);
        float fill = 1.0 - subject * (0.21 * (1.0 - light));
        float inner = max(0.65 * fold, 0.8 * seam);
        float ink = max(0.99 * rim, inner * 0.76);
        float inkColor = 0.017;

        if (style == 1) {
            fill -= contact * 0.19;
        } else if (style == 2) {
            fill = 1.0 - subject * (0.26 * (1.0 - light)) - contact * 0.38;
            ink = max(rim * 0.35, inner * 0.22);
            inkColor = 0.35;
        } else if (style == 3) {
            fill = 1.0;
            ink = max(rim, inner);
            inkColor = 0.005;
        } else if (style == 4) {
            fill = mix(1.0, light > 0.7 ? 0.93 : light > 0.42 ? 0.64 : 0.29, subject);
            ink = max(rim, inner * 0.84);
        } else if (style == 5) {
            vec2 grid = vec2(pixel.x + pixel.y, pixel.y - pixel.x) * 0.707107;
            float dotDistance = length(fract(grid / 6.0) - 0.5);
            float dotRadius = 0.39 * (1.0 - smoothstep(0.24, 0.84, light));
            float dots = (1.0 - smoothstep(dotRadius - 0.06, dotRadius + 0.05, dotDistance)) * step(0.03, dotRadius);
            fill = 1.0 - subject * dots * 0.9;
            ink = max(rim, inner * 0.68);
        } else {
            float stroke = 1.0 - smoothstep(0.11, 0.31, fract((pixel.x - pixel.y * 0.54) / 5.0));
            float grain = hash(floor(pixel));
            fill = 1.0 - subject * ((1.0 - light) * (0.08 + stroke * 0.35) + grain * 0.035);
            ink = max(rim * 0.72, inner * 0.62) * (0.64 + grain * 0.36);
            inkColor = 0.10;
        }

        float shade = mix(fill, inkColor, clamp(ink * intensity, 0.0, 1.0));
        gl_FragColor = vec4(vec3(shade), 1.0);
        #include <colorspace_fragment>
    }
`;

class OutlineStylesPass {
    constructor() {
        this.target = new WebGLRenderTarget(1, 1, {
            minFilter: NearestFilter,
            magFilter: NearestFilter,
            depthTexture: new DepthTexture(1, 1, UnsignedIntType),
            stencilBuffer: false,
        });
        this.parts = new Map();
        this.clearColor = new Color();
        this.material = new ShaderMaterial({
            depthWrite: false,
            depthTest: false,
            uniforms: {
                geometryBuffer: { value: this.target.texture },
                depthBuffer: { value: this.target.depthTexture },
                size: { value: new Vector2(1, 1) },
                pixelRatio: { value: 1 },
                nearPlane: { value: 0.1 },
                farPlane: { value: 100 },
                width: { value: 1.5 },
                intensity: { value: 1 },
                style: { value: 1 },
            },
            vertexShader: /* glsl */`
                varying vec2 screenUv;
                void main() {
                    screenUv = uv;
                    gl_Position = vec4(position.xy, 0.0, 1.0);
                }
            `,
            fragmentShader: compositeFragment,
        });
        this.quad = new FullScreenQuad(this.material);
    }

    // Part ids wrap after 255 meshes, so two distant meshes can share an id.
    // The source material supplies the side and any alpha-tested cutout.
    partMaterial(index, source) {
        const code = index === 0 ? 0 : 1 + (index - 1) % 255;
        const side = source?.side ?? FrontSide;
        const mask = source?.alphaTest > 0 && source.map ? source.map : null;
        const key = `${code}:${side}:${mask ? `${mask.uuid}:${source.alphaTest}` : ''}`;
        let material = this.parts.get(key);
        if (!material) {
            material = new ShaderMaterial({
                vertexShader: geometryVertex,
                fragmentShader: geometryFragment,
                side,
                defines: mask ? { ALPHA_MASK: '' } : {},
                uniforms: {
                    part: { value: code / 255 },
                    alphaMap: { value: mask },
                    alphaTest: { value: mask ? source.alphaTest : 0 },
                },
            });
            this.parts.set(key, material);
        }
        return material;
    }

    setSize(width, height, pixelRatio) {
        this.target.setSize(width, height);
        this.material.uniforms.size.value.set(width, height);
        this.material.uniforms.pixelRatio.value = pixelRatio;
    }

    capture(renderer, scene, camera, meshes) {
        const background = scene.background;
        const clearAlpha = renderer.getClearAlpha();
        renderer.getClearColor(this.clearColor);
        scene.background = null;
        meshes.forEach(({ mesh, material }) => {
            mesh.material = material;
        });
        try {
            // Alpha 0 marks empty pixels as background in the part channel.
            renderer.setClearColor(0x000000, 0);
            renderer.setRenderTarget(this.target);
            renderer.render(scene, camera);
        } finally {
            meshes.forEach(({ mesh, original }) => {
                mesh.material = original;
            });
            scene.background = background;
            renderer.setClearColor(this.clearColor, clearAlpha);
            renderer.setRenderTarget(null);
        }
        this.material.uniforms.nearPlane.value = camera.near;
        this.material.uniforms.farPlane.value = camera.far;
    }

    render(renderer, params) {
        const { uniforms } = this.material;
        uniforms.style.value = params.style;
        uniforms.width.value = params.width;
        uniforms.intensity.value = params.intensity;
        this.quad.render(renderer);
    }

    dispose() {
        this.parts.forEach((material) => material.dispose());
        this.target.dispose();
        this.material.dispose();
        this.quad.dispose();
    }
}

export { OutlineStylesPass };
