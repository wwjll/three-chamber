import {
    Color,
    DepthTexture,
    DoubleSide,
    FrontSide,
    GLSL3,
    LinearFilter,
    Matrix4,
    NearestFilter,
    ShaderMaterial,
    UnsignedIntType,
    Vector2,
    Vector3,
    WebGLRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// Ink wash (shui-mo) rendering in three stages:
// 1. Surface: scene materials write view normals, line weight, ink tone,
//    a world-anchored grain, wetness and an optional pigment into three
//    render targets.
// 2. Ink layer: mist from depth and height fades the tone, and depth and
//    normal discontinuities become brush lines.
// 3. Paper: pigment and ink bleed into a procedural rice paper, colour first
//    and ink on top.
// Every noise that moves with the scene is sampled in world space, so strokes
// stay on the surfaces while the camera moves. Only the paper is screen-fixed.

// Palettes follow traditional schools: pure ink, ink with a few cinnabar
// accents, light crimson (qianjiang: ochre and indigo washes over the ink)
// and blue-green (qinglu: opaque mineral greens and blues over light ink).
const InkPalette = Object.freeze({ INK: 0, ACCENTS: 1, LIGHT_CRIMSON: 2, BLUE_GREEN: 3 });

// Pigment roles a material can take; each palette decides the colour.
const InkPigment = Object.freeze({ NONE: 0, ROCK: 1, FAR: 2, FOLIAGE: 3, WOOD: 4, WATER: 5, ACCENT: 6 });

const noiseChunk = /* glsl */`
    float hash13(vec3 point) {
        point = fract(point * 0.1031);
        point += dot(point, point.zyx + 31.32);
        return fract((point.x + point.y) * point.z);
    }

    float valueNoise(vec3 point) {
        vec3 cell = floor(point);
        vec3 f = fract(point);
        vec3 u = f * f * (3.0 - 2.0 * f);
        return mix(
            mix(mix(hash13(cell), hash13(cell + vec3(1.0, 0.0, 0.0)), u.x),
                mix(hash13(cell + vec3(0.0, 1.0, 0.0)), hash13(cell + vec3(1.0, 1.0, 0.0)), u.x), u.y),
            mix(mix(hash13(cell + vec3(0.0, 0.0, 1.0)), hash13(cell + vec3(1.0, 0.0, 1.0)), u.x),
                mix(hash13(cell + vec3(0.0, 1.0, 1.0)), hash13(cell + vec3(1.0, 1.0, 1.0)), u.x), u.y),
            u.z);
    }

    float fbm(vec3 point) {
        float sum = 0.0;
        float amplitude = 0.5;
        for (int octave = 0; octave < 4; octave++) {
            sum += amplitude * valueNoise(point);
            point = point * 2.03 + 17.1;
            amplitude *= 0.5;
        }
        return sum / 0.9375;
    }
`;

const surfaceVertex = /* glsl */`
    #include <common>
    #include <color_pars_vertex>
    #include <morphtarget_pars_vertex>
    #include <skinning_pars_vertex>
    out vec3 worldPosition;
    out vec3 worldNormal;
    out vec3 viewNormal;
    out vec2 albedoUv;

    // three's morph and skinning chunks run first, so animated glTF models
    // write their deformed surface like any static mesh.
    void main() {
        #include <color_vertex>
        #include <morphinstance_vertex>
        #include <morphcolor_vertex>
        #include <beginnormal_vertex>
        #include <morphnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <skinning_vertex>
        vec4 world = modelMatrix * vec4(transformed, 1.0);
        worldPosition = world.xyz;
        worldNormal = transpose(inverse(mat3(modelMatrix))) * objectNormal;
        viewNormal = normalMatrix * objectNormal;
        albedoUv = uv;
        gl_Position = projectionMatrix * viewMatrix * world;
    }
`;

const surfaceFragment = /* glsl */`
    precision highp float;
    uniform vec3 lightDirection;
    uniform float levels;
    uniform float density;
    uniform int palette;
    uniform float sceneColor;
    uniform float tone;
    uniform float contrast;
    uniform float cun;
    uniform vec3 cunScale;
    uniform float moss;
    uniform float mossScale;
    uniform float line;
    uniform float wet;
    uniform int pigment;
    uniform vec3 albedoColor;
    uniform float opacity;
    uniform float alphaCutoff;
    uniform float albedoInk;
    #ifdef USE_ALBEDO_MAP
        uniform sampler2D albedoMap;
    #endif
    #include <color_pars_fragment>
    in vec3 worldPosition;
    in vec3 worldNormal;
    in vec3 viewNormal;
    in vec2 albedoUv;
    layout(location = 0) out vec4 surfaceOut;
    layout(location = 1) out vec4 inkOut;
    layout(location = 2) out vec4 pigmentOut;
    ${noiseChunk}

    vec3 pigmentColor(vec3 srgb) {
        return pow(srgb, vec3(2.2));
    }

    void main() {
        vec4 albedo = vec4(albedoColor, opacity);
        #ifdef USE_ALBEDO_MAP
            albedo *= texture(albedoMap, albedoUv);
        #endif
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
            albedo *= vColor;
        #endif
        if (albedo.a < alphaCutoff) {
            discard;
        }

        // Meshes without normals, such as low-poly morph animals, take the
        // face normal from screen derivatives; it always faces the camera.
        #ifdef INK_FLAT_NORMALS
            vec3 normal = normalize(cross(dFdx(worldPosition), dFdy(worldPosition)));
            vec3 cameraNormal = normalize(mat3(viewMatrix) * normal);
        #else
            float facing = gl_FrontFacing ? 1.0 : -1.0;
            vec3 normal = normalize(worldNormal) * facing;
            vec3 cameraNormal = normalize(viewNormal) * facing;
        #endif

        // "Five shades of ink": half-Lambert light quantized into soft bands.
        float lambert = dot(normal, lightDirection) * 0.5 + 0.5;
        float band = lambert * levels;
        float lit = (floor(band) + smoothstep(0.3, 0.7, fract(band))) / levels;
        float shade = 1.0 - lit;
        float ink = tone * mix(1.0 - contrast, 1.0, shade);

        // Texture strokes (cun): anisotropic noise stretched along the slope
        // reads as hemp-fiber strokes, gathered on the shadowed side.
        float fiber = fbm(worldPosition * cunScale);
        ink += cun * smoothstep(0.52, 0.74, fiber) * (0.35 + 0.65 * shade);

        // Dark albedo, such as texture detail or a black mane, reads as ink.
        float luminance = clamp(dot(albedo.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
        ink += albedoInk * (1.0 - sqrt(luminance));

        // Moss dots: sparse round marks on upward-facing ground.
        vec3 cellPoint = worldPosition * mossScale;
        vec3 cell = floor(cellPoint);
        vec3 center = 0.25 + 0.5 * vec3(hash13(cell), hash13(cell + 7.1), hash13(cell + 13.7));
        float speckle = 1.0 - smoothstep(0.13, 0.2, length(fract(cellPoint) - center));
        speckle *= step(0.55, hash13(cell + 3.3)) * smoothstep(0.55, 0.85, normal.y);
        ink = max(ink, moss * speckle);

        // Pigment is stored premultiplied by its strength. Ochre (zheshi),
        // indigo (huaqing), gamboge (tenghuang), cinnabar (zhusha),
        // malachite (shilu) and azurite (shiqing) are the classic colours.
        vec3 ochre = pigmentColor(vec3(0.76, 0.56, 0.32));
        vec3 indigo = pigmentColor(vec3(0.33, 0.43, 0.5));
        vec3 sapGreen = pigmentColor(vec3(0.5, 0.58, 0.34));
        vec3 cinnabar = pigmentColor(vec3(0.82, 0.22, 0.12));
        vec3 malachite = pigmentColor(vec3(0.33, 0.6, 0.47));
        vec3 azurite = pigmentColor(vec3(0.17, 0.4, 0.66));
        vec3 color = vec3(0.0);
        float strength = 0.0;
        if (palette == ${InkPalette.ACCENTS}) {
            if (pigment == ${InkPigment.ACCENT}) {
                color = cinnabar;
                strength = 0.95;
            }
        } else if (palette == ${InkPalette.LIGHT_CRIMSON}) {
            // Ochre on the lit faces, cooled with indigo toward the shadow.
            ink *= 0.85;
            if (pigment == ${InkPigment.ROCK}) {
                color = mix(ochre, indigo, 0.45 * shade);
                strength = 0.3 + 0.25 * lit + 0.15 * fiber;
            } else if (pigment == ${InkPigment.FAR}) {
                color = indigo;
                strength = 0.35;
            } else if (pigment == ${InkPigment.FOLIAGE}) {
                color = mix(sapGreen, indigo, 0.5 * shade);
                strength = 0.45;
            } else if (pigment == ${InkPigment.WOOD}) {
                color = ochre;
                strength = 0.4;
            } else if (pigment == ${InkPigment.WATER}) {
                color = indigo;
                strength = 0.08;
            } else if (pigment == ${InkPigment.ACCENT}) {
                color = cinnabar;
                strength = 0.85;
            }
        } else if (palette == ${InkPalette.BLUE_GREEN}) {
            // Ochre underpainting at the foot, malachite on the slopes, and
            // azurite on the high ridges and in the shaded folds above them.
            ink *= 0.55;
            if (pigment == ${InkPigment.ROCK}) {
                float rise = smoothstep(1.0, 7.0, worldPosition.y + 5.0 * fiber);
                float crest = clamp(smoothstep(14.0, 30.0, worldPosition.y + 8.0 * fiber)
                    + 0.5 * shade * smoothstep(0.5, 0.7, fiber), 0.0, 1.0);
                color = mix(mix(ochre, malachite, rise), azurite, crest * rise * rise);
                strength = 0.8;
            } else if (pigment == ${InkPigment.FAR}) {
                color = azurite;
                strength = 0.6;
            } else if (pigment == ${InkPigment.FOLIAGE}) {
                color = malachite;
                strength = 0.75;
            } else if (pigment == ${InkPigment.WOOD}) {
                color = ochre;
                strength = 0.6;
            } else if (pigment == ${InkPigment.WATER}) {
                color = mix(malachite, azurite, fiber);
                strength = 0.25;
            } else if (pigment == ${InkPigment.ACCENT}) {
                color = cinnabar;
                strength = 1.0;
            }
        }
        strength = clamp(strength, 0.0, 1.0);

        // Scene colour lays the model's own hue over the palette. Value is
        // left to the ink, so the hue is normalized to full brightness and
        // weighted by saturation; grey surfaces keep the palette colour.
        float brightest = max(max(albedo.r, albedo.g), albedo.b);
        float saturation = (brightest - min(min(albedo.r, albedo.g), albedo.b)) / max(brightest, 1e-3);
        float sceneStrength = sceneColor * clamp(saturation * 2.0, 0.0, 1.0);
        vec4 palettePigment = vec4(color * strength, strength);
        vec4 scenePigment = vec4(albedo.rgb / max(brightest, 1e-3), 1.0) * sceneStrength;

        surfaceOut = vec4(cameraNormal * 0.5 + 0.5, max(line, 1.0 / 255.0));
        inkOut = vec4(clamp(ink * density, 0.0, 1.0), valueNoise(worldPosition * 1.3), wet, 1.0);
        pigmentOut = scenePigment + palettePigment * (1.0 - sceneStrength);
    }
`;

const quadVertex = /* glsl */`
    varying vec2 screenUv;
    void main() {
        screenUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
    }
`;

const inkFragment = /* glsl */`
    uniform sampler2D surfaceBuffer;
    uniform sampler2D inkBuffer;
    uniform sampler2D pigmentBuffer;
    uniform sampler2D depthBuffer;
    uniform vec2 size;
    uniform float pixelRatio;
    uniform mat4 projectionInverse;
    uniform mat4 cameraWorld;
    uniform float lineWidth;
    uniform float dryBrush;
    uniform float mistDensity;
    uniform float mistBase;
    uniform float mistTop;
    uniform float mistClear;
    uniform float cloudHeight;
    uniform float cloudThickness;
    uniform float time;
    varying vec2 screenUv;
    layout(location = 0) out vec4 inkOut;
    layout(location = 1) out vec4 pigmentOut;
    ${noiseChunk}

    vec3 viewPosition(vec2 uv) {
        // Explicit LOD: this runs inside the branchy edge loop, where
        // implicit derivatives are undefined.
        float depth = textureLod(depthBuffer, uv, 0.0).r;
        vec4 view = projectionInverse * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        return view.xyz / view.w;
    }

    // Inverse view depth is linear in screen space across a plane, so its
    // second difference stays near zero on flat and gently curved surfaces
    // and spikes only at real depth breaks, even at grazing angles.
    float inverseDepth(vec2 uv) {
        return -1.0 / viewPosition(uv).z;
    }

    void main() {
        vec4 surface = texture2D(surfaceBuffer, screenUv);
        vec4 ink = texture2D(inkBuffer, screenUv);
        float covered = step(0.5 / 255.0, surface.a);
        if (covered < 0.5) {
            inkOut = vec4(0.0, 0.0, 1.0, 0.5);
            pigmentOut = vec4(0.0);
            return;
        }

        vec3 view = viewPosition(screenUv);
        vec3 world = (cameraWorld * vec4(view, 1.0)).xyz;
        float distance = length(view);

        // Distance haze, a ground mist band whose upper edge billows with
        // drifting noise, and a broken cloud belt that cuts peaks at the
        // waist. Both bands clear near the camera so the foreground keeps
        // its ink.
        float haze = 1.0 - exp(-distance * mistDensity);
        float billow = fbm(vec3(world.x * 0.03 + time, world.y * 0.08, world.z * 0.03 + time * 0.4));
        float top = mistBase + (mistTop - mistBase) * (0.35 + 1.3 * billow);
        float band = 1.0 - smoothstep(mistBase, max(top, mistBase + 0.01), world.y);
        float drift = fbm(vec3(world.x * 0.04 - time * 1.3, world.y * 0.1, world.z * 0.04 + time * 0.2));
        float belt = 1.0 - smoothstep(0.0, cloudThickness, abs(world.y - cloudHeight - (drift - 0.5) * cloudThickness * 2.0));
        belt *= smoothstep(0.38, 0.62, drift);
        float clear = smoothstep(mistClear, mistClear * 2.0, distance);
        float mist = 1.0 - (1.0 - haze) * (1.0 - band * clear) * (1.0 - belt * clear);

        // Brush pressure varies with the world-anchored grain, and distant
        // lines thin out like strokes on a smaller brush.
        float pressure = 0.55 + 0.9 * ink.g;
        float radius = max(1.0, lineWidth * pressure * pixelRatio * clamp(sqrt(30.0 / distance), 0.4, 1.0));
        vec3 normal = surface.rgb * 2.0 - 1.0;
        float center = inverseDepth(screenUv);
        float edge = 0.0;
        for (int index = 0; index < 4; index++) {
            float angle = float(index) * 0.78539816;
            vec2 offset = vec2(cos(angle), sin(angle)) * radius / size;
            vec4 surfaceA = textureLod(surfaceBuffer, screenUv + offset, 0.0);
            vec4 surfaceB = textureLod(surfaceBuffer, screenUv - offset, 0.0);
            float coveredA = step(0.5 / 255.0, surfaceA.a);
            float coveredB = step(0.5 / 255.0, surfaceB.a);
            edge = max(edge, 1.0 - coveredA * coveredB);
            if (coveredA * coveredB > 0.5) {
                float curvature = abs(inverseDepth(screenUv + offset) + inverseDepth(screenUv - offset) - 2.0 * center) / center;
                edge = max(edge, smoothstep(0.02, 0.08, curvature));
                vec3 normalA = surfaceA.rgb * 2.0 - 1.0;
                vec3 normalB = surfaceB.rgb * 2.0 - 1.0;
                edge = max(edge, 0.7 * smoothstep(0.25, 0.6, 1.0 - dot(normalA, normalB)));
            }
        }

        // Dry brush: the stroke breaks where the grain falls below the
        // threshold, leaving "flying white" gaps.
        float dry = smoothstep(dryBrush - 0.08, dryBrush + 0.08, ink.g + 0.3 * valueNoise(world * 4.0));
        float line = edge * surface.a * dry * (1.0 - 0.9 * mist);
        inkOut = vec4(ink.r * (1.0 - mist), line, mist, ink.b);
        pigmentOut = texture2D(pigmentBuffer, screenUv) * (1.0 - mist);
    }
`;

const paperFragment = /* glsl */`
    uniform sampler2D inkLayer;
    uniform sampler2D pigmentLayer;
    uniform vec2 size;
    uniform float pixelRatio;
    uniform float bleed;
    uniform float grain;
    uniform vec3 paperColor;
    uniform vec3 inkColor;
    uniform int view;
    varying vec2 screenUv;
    ${noiseChunk}

    void main() {
        // Paper is laid out in CSS pixels so its texture keeps the same scale
        // on every device pixel ratio.
        vec2 point = gl_FragCoord.xy / pixelRatio;
        vec2 slanted = mat2(0.8, 0.6, -0.6, 0.8) * point;
        vec2 crossed = mat2(0.5, -0.866, 0.866, 0.5) * point;
        float fibers = smoothstep(0.72, 0.92, valueNoise(vec3(slanted.x * 0.5, slanted.y * 0.03, 1.0)))
            + 0.7 * smoothstep(0.75, 0.95, valueNoise(vec3(crossed.x * 0.6, crossed.y * 0.025, 5.0)));
        float sizing = fbm(vec3(point * 0.004, 2.0));
        float speck = hash13(vec3(floor(point * 0.8), 9.0));
        float absorb = clamp(0.5 * sizing + 0.35 * fibers + 0.15 * speck, 0.0, 1.0);

        vec4 center = texture2D(inkLayer, screenUv);
        vec4 pigmentCenter = texture2D(pigmentLayer, screenUv);
        vec2 blurred = center.rg * 2.0;
        vec4 pigmentBlurred = pigmentCenter * 2.0;
        float radius = bleed * pixelRatio * (0.35 + 0.65 * center.a) * (0.6 + 0.8 * absorb);
        float spin = 6.2831853 * hash13(vec3(floor(point), 3.0));
        for (int index = 0; index < 12; index++) {
            float angle = float(index) * 2.3999632 + spin;
            float reach = radius * sqrt((float(index) + 0.5) / 12.0);
            vec2 tap = screenUv + vec2(cos(angle), sin(angle)) * reach / size;
            blurred += texture2D(inkLayer, tap).rg;
            pigmentBlurred += texture2D(pigmentLayer, tap);
        }
        blurred /= 14.0;
        pigmentBlurred /= 14.0;

        // Ink spreads into the paper, while pigment pools along the inner
        // edge of each wash and darkens it.
        float pooling = max(0.0, center.r - blurred.r);
        float wash = clamp(mix(center.r, blurred.r, 0.75) + 1.2 * pooling, 0.0, 1.0);
        float line = clamp(max(center.g * 0.85, blurred.g * 1.15), 0.0, 1.0);
        float ink = 1.0 - (1.0 - wash) * (1.0 - line);
        ink = clamp(ink * mix(1.0, 0.75 + 0.5 * absorb, grain), 0.0, 1.0);
        vec3 paper = paperColor * (1.0 - grain * (0.07 * sizing + 0.04 * fibers));

        // Colour goes down before the ink. It bleeds with the same taps,
        // collects along the rim of each wash and settles unevenly into the
        // paper fibres like a granulating mineral pigment. Pigment filters
        // the paper instead of covering it, so thin washes keep their hue.
        vec4 pigment = mix(pigmentCenter, pigmentBlurred, 0.6);
        float rim = max(0.0, pigmentCenter.a - pigmentBlurred.a);
        float settle = mix(1.0, 0.7 + 0.6 * absorb, grain);
        float strength = clamp((pigment.a + 0.8 * rim) * settle, 0.0, 1.0);
        vec3 hue = pigment.rgb / max(pigment.a, 1.0 / 255.0);
        vec3 tinted = paper * mix(vec3(1.0), hue, strength);

        vec3 color;
        if (view == 1) {
            color = mix(tinted, inkColor, wash);
        } else if (view == 2) {
            color = mix(paper, inkColor, line);
        } else if (view == 3) {
            color = mix(inkColor, paper, center.b);
        } else if (view == 4) {
            color = mix(vec3(1.0), inkColor, 1.0 - (1.0 - center.r) * (1.0 - center.g));
        } else if (view == 5) {
            color = tinted;
        } else {
            color = mix(tinted, inkColor, ink);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
    }
`;

class InkWashPass {
    constructor() {
        this.surfaceTarget = new WebGLRenderTarget(1, 1, {
            count: 3,
            minFilter: NearestFilter,
            magFilter: NearestFilter,
            depthTexture: new DepthTexture(1, 1, UnsignedIntType),
            stencilBuffer: false,
        });
        this.inkTarget = new WebGLRenderTarget(1, 1, {
            count: 2,
            minFilter: LinearFilter,
            magFilter: LinearFilter,
            depthBuffer: false,
        });
        // Shared by every surface material, so one update reaches all of them.
        this.surfaceUniforms = {
            lightDirection: { value: new Vector3(0, 1, 0) },
            levels: { value: 4 },
            density: { value: 1 },
            palette: { value: InkPalette.INK },
            sceneColor: { value: 0 },
        };
        this.materials = new Set();
        this.clearColor = new Color();
        const [surfaceBuffer, inkBuffer, pigmentBuffer] = this.surfaceTarget.textures;
        const [inkLayer, pigmentLayer] = this.inkTarget.textures;
        this.inkMaterial = new ShaderMaterial({
            glslVersion: GLSL3,
            depthTest: false,
            depthWrite: false,
            uniforms: {
                surfaceBuffer: { value: surfaceBuffer },
                inkBuffer: { value: inkBuffer },
                pigmentBuffer: { value: pigmentBuffer },
                depthBuffer: { value: this.surfaceTarget.depthTexture },
                size: { value: new Vector2(1, 1) },
                pixelRatio: { value: 1 },
                projectionInverse: { value: new Matrix4() },
                cameraWorld: { value: new Matrix4() },
                lineWidth: { value: 1.5 },
                dryBrush: { value: 0.2 },
                mistDensity: { value: 0.006 },
                mistBase: { value: 0 },
                mistTop: { value: 12 },
                mistClear: { value: 20 },
                cloudHeight: { value: 20 },
                cloudThickness: { value: 0 },
                time: { value: 0 },
            },
            vertexShader: quadVertex,
            fragmentShader: inkFragment,
        });
        this.paperMaterial = new ShaderMaterial({
            depthTest: false,
            depthWrite: false,
            uniforms: {
                inkLayer: { value: inkLayer },
                pigmentLayer: { value: pigmentLayer },
                size: { value: new Vector2(1, 1) },
                pixelRatio: { value: 1 },
                bleed: { value: 3 },
                grain: { value: 0.6 },
                paperColor: { value: new Color() },
                inkColor: { value: new Color() },
                view: { value: 0 },
            },
            vertexShader: quadVertex,
            fragmentShader: paperFragment,
        });
        this.inkQuad = new FullScreenQuad(this.inkMaterial);
        this.paperQuad = new FullScreenQuad(this.paperMaterial);
    }

    // tone is the darkest ink the surface reaches in full shadow; contrast
    // sets how much of it the lit side gives back to the paper. cunScale sets
    // the stroke noise frequency per world axis; a low y frequency stretches
    // strokes down the slope. line scales the outline, and wet scales how far
    // the ink bleeds into the paper. pigment is an InkPigment role that the
    // active palette turns into a colour.
    // color, map and vertex colours give the albedo that scene colour and
    // albedoInk draw on; alphaCutoff discards cut-out texels. flatShading
    // derives face normals for geometry without them.
    createMaterial({
        tone = 0.7,
        contrast = 0.78,
        cun = 0.3,
        cunScale = [0.6, 0.12, 0.6],
        moss = 0,
        mossScale = 1.6,
        line = 1,
        wet = 0.5,
        pigment = InkPigment.NONE,
        color = 0xffffff,
        map = null,
        opacity = 1,
        alphaCutoff = 0,
        albedoInk = 0,
        vertexColors = false,
        flatShading = false,
        doubleSided = false,
    } = {}) {
        const material = new ShaderMaterial({
            glslVersion: GLSL3,
            side: doubleSided ? DoubleSide : FrontSide,
            vertexColors,
            defines: {
                ...(map && { USE_ALBEDO_MAP: '' }),
                ...(flatShading && { INK_FLAT_NORMALS: '' }),
            },
            uniforms: {
                ...this.surfaceUniforms,
                tone: { value: tone },
                contrast: { value: contrast },
                cun: { value: cun },
                cunScale: { value: new Vector3(...cunScale) },
                moss: { value: moss },
                mossScale: { value: mossScale },
                line: { value: line },
                wet: { value: wet },
                pigment: { value: pigment },
                albedoColor: { value: new Color(color) },
                albedoMap: { value: map },
                opacity: { value: opacity },
                alphaCutoff: { value: alphaCutoff },
                albedoInk: { value: albedoInk },
            },
            vertexShader: surfaceVertex,
            fragmentShader: surfaceFragment,
        });
        this.materials.add(material);
        return material;
    }

    setSize(width, height, pixelRatio) {
        this.surfaceTarget.setSize(width, height);
        this.inkTarget.setSize(width, height);
        for (const { uniforms } of [this.inkMaterial, this.paperMaterial]) {
            uniforms.size.value.set(width, height);
            uniforms.pixelRatio.value = pixelRatio;
        }
    }

    // Renders the surface buffers. Only needed when the camera, the scene or
    // a surface setting changes; mist and paper can update without it.
    capture(renderer, scene, camera, { lightDirection, levels, density, palette = InkPalette.INK, sceneColor = 0 }) {
        this.surfaceUniforms.lightDirection.value.copy(lightDirection).normalize();
        this.surfaceUniforms.levels.value = levels;
        this.surfaceUniforms.density.value = density;
        this.surfaceUniforms.palette.value = palette;
        this.surfaceUniforms.sceneColor.value = sceneColor;
        const background = scene.background;
        const clearAlpha = renderer.getClearAlpha();
        renderer.getClearColor(this.clearColor);
        scene.background = null;
        try {
            // Alpha 0 in the surface buffer marks empty paper.
            renderer.setClearColor(0x000000, 0);
            renderer.setRenderTarget(this.surfaceTarget);
            renderer.render(scene, camera);
        } finally {
            scene.background = background;
            renderer.setClearColor(this.clearColor, clearAlpha);
            renderer.setRenderTarget(null);
        }
        this.inkMaterial.uniforms.projectionInverse.value.copy(camera.projectionMatrixInverse);
        this.inkMaterial.uniforms.cameraWorld.value.copy(camera.matrixWorld);
    }

    render(renderer, params, time) {
        const ink = this.inkMaterial.uniforms;
        ink.lineWidth.value = params.lineWidth;
        ink.dryBrush.value = params.dryBrush;
        ink.mistDensity.value = params.mistDensity;
        ink.mistBase.value = params.mistBase;
        ink.mistTop.value = params.mistTop;
        ink.mistClear.value = params.mistClear;
        ink.cloudHeight.value = params.cloudHeight;
        ink.cloudThickness.value = params.cloudThickness;
        ink.time.value = time;
        const paper = this.paperMaterial.uniforms;
        paper.bleed.value = params.bleed;
        paper.grain.value = params.grain;
        paper.paperColor.value.set(params.paper);
        paper.inkColor.value.set(params.ink);
        paper.view.value = params.view;
        renderer.setRenderTarget(this.inkTarget);
        this.inkQuad.render(renderer);
        renderer.setRenderTarget(null);
        this.paperQuad.render(renderer);
    }

    dispose() {
        this.materials.forEach((material) => material.dispose());
        this.surfaceTarget.dispose();
        this.inkTarget.dispose();
        this.inkMaterial.dispose();
        this.paperMaterial.dispose();
        this.inkQuad.dispose();
        this.paperQuad.dispose();
    }
}

export { InkPalette, InkPigment, InkWashPass };
