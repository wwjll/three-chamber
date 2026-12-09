// Fractal architecture from signed distance fields, drawn by sphere tracing
// in one full-screen shader. Every scene repeats space with mod() and folds
// it with abs(), so a few lines of distance code fill an endless world:
// a temple of columns whose vaults are pierced by a Sierpinski carpet and
// corridors through an infinite Menger sponge. Fold levels add one generation
// of the fractal each; the twist rotates every generation against the last.
// The hit tolerance grows with the pixel footprint along the ray, so far
// geometry stops at the pixel size and the march stays cheap.
// The camera flies straight through each scene and can be paused, and the
// stats panel lists the selected scene's distance formula. While the view
// moves, frames render at the motion scale.
// Distance functions, domain repetition, soft shadows and occlusion follow
// Inigo Quilez's articles (https://iquilezles.org/articles/).
import {
    BufferGeometry,
    Camera,
    Float32BufferAttribute,
    MathUtils,
    Matrix4,
    Mesh,
    PerspectiveCamera,
    ShaderMaterial,
    Vector2,
    Vector3,
    WebGLRenderer,
} from 'three';
import { Pane } from 'tweakpane';

const MAX_FRAME_SECONDS = 0.1;
// Frames within this window of the last change render at the motion scale;
// the first frame after it renders at full resolution.
const SETTLE_MS = 200;

// `levels` names what one fold level adds. `formula` is the distance
// function as the stats panel lists it, with n fold levels and the twist θ.
const scenes = {
    temple: {
        label: 'Temple',
        id: 0,
        levels: 'carpet levels',
        flight: { height: 1.7, speed: 1.6, pitch: 0.14 },
        formula: [
            'q        = mod(xz + 2, 4) - 2 · one 4 m bay, folded by abs(q)',
            'column   = max(|abs(q) - 2| - 0.3, y - 3) · fluted',
            'vault    = max(|y - 4.2| - 1.2, 2 - min(|(q.y, y - 3)|, |(q.x, y - 3)|))',
            'shaft_i  = -rect(R(i·θ) (mod(xz + s_i/2, s_i) - s_i/2), s_i/6) · s_i = 4/3^i',
            'd        = min(y, column, trim, max(vault, shaft_0 … shaft_n-1))',
        ],
        settings: { iterations: 3, twist: 0, stepFactor: 0.8, far: 60, fog: 0.03, azimuth: 30, elevation: 62 },
    },
    corridors: {
        label: 'Menger corridors',
        id: 1,
        levels: 'sponge levels',
        flight: { height: 0, speed: 0.8, pitch: 0 },
        formula: [
            'a_i      = abs(mod(3^i z_i + 1, 2) - 1) · z_0 = p, z_i+1 = R(θ) z_i in xz',
            'cross_i  = (min(max(a.x, a.y), max(a.y, a.z), max(a.z, a.x)) - 1/3) / 3^i',
            'd        = max(y - 3, -cross_0 … -cross_n-1)',
        ],
        settings: { iterations: 4, twist: 0, stepFactor: 0.8, far: 50, fog: 0.05, azimuth: 30, elevation: 78 },
    },
};
const sceneOptions = Object.fromEntries(Object.entries(scenes).map(([key, { label }]) => [label, key]));
const viewOptions = {
    Final: 0,
    Normals: 1,
    'March steps': 2,
    Material: 3,
    'Ambient occlusion': 4,
    'Soft shadow': 5,
};
const viewNames = Object.fromEntries(Object.entries(viewOptions).map(([name, value]) => [value, name]));
const params = {
    scene: 'temple',
    flightSpeed: 1,
    view: 0,
    iterations: 3,
    twist: 0,
    maxSteps: 256,
    stepFactor: 0.8,
    detail: 1,
    far: 60,
    maxPixelRatio: 2,
    motionScale: 1,
    shadows: true,
    softness: 64,
    ao: 1,
    fog: 0.03,
    azimuth: 30,
    elevation: 62,
};
const statsTitle = document.querySelector('#stats-title');
const statsBody = document.querySelector('#stats-body');
let statsCollapsed = false;
let flightPaused = false;
let pauseButton;

const vertexShader = /* glsl */ `
void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const fragmentShader = /* glsl */ `
#define MAX_LEVELS 6
#define MAX_STEPS 512
#define SHADOW_STEPS 96
// Shadow rays stop after this many metres; farther occluders barely change
// the penumbra.
#define SHADOW_REACH 14.0
#define FLOOR 0
#define STONE 1
#define ACCENT 2

uniform vec2 uResolution;
uniform mat4 uCameraWorld;
uniform mat4 uInverseProjection;
uniform float uPixelAngle;
uniform int uView;
uniform int uIterations;
uniform float uTwist;
uniform int uMaxSteps;
uniform float uStepFactor;
uniform float uDetail;
uniform float uFar;
uniform bool uShadows;
uniform float uSoftness;
uniform float uAo;
uniform float uFog;
uniform vec3 uLightDirection;

// Material and tint of the closest part, written by every distance
// evaluation; shading reads them right after evaluating the hit.
int surface;
float tint;

float closest(float d, float part, int id, float shade) {
    if (part < d) {
        surface = id;
        tint = shade;
    }
    return min(d, part);
}

mat2 rotate(float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return mat2(c, s, -s, c);
}


float sdBox(vec3 p, vec3 halfSize) {
    vec3 q = abs(p) - halfSize;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float sdRect(vec2 p, vec2 halfSize) {
    vec2 q = abs(p) - halfSize;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

#if SCENE == 0
#define CELL 4.0
#define SPRING 3.0
// mod() repeats one 4 m bay forever and abs() folds it, so the four
// columns on its corners and the two crossing barrel vaults over it are
// each written once. Shafts cut the roof as a Sierpinski carpet: level i
// repeats every CELL / 3^i and opens the middle ninth of each square.
float sceneDistance(vec3 p) {
    surface = FLOOR;
    tint = 0.0;
    float d = p.y;
    vec2 q = mod(p.xz + 0.5 * CELL, CELL) - 0.5 * CELL;
    vec2 corner = abs(q) - 0.5 * CELL;
    float flute = 0.015 * cos(20.0 * atan(corner.y, corner.x));
    d = closest(d, max(length(corner) - 0.3 - flute, p.y - SPRING), STONE, 0.0);
    vec3 pier = vec3(corner.x, p.y, corner.y);
    float trim = min(
        sdBox(pier - vec3(0.0, 0.15, 0.0), vec3(0.45, 0.15, 0.45)),
        sdBox(pier - vec3(0.0, SPRING - 0.12, 0.0), vec3(0.42, 0.12, 0.42)));
    d = closest(d, trim, ACCENT, 0.0);

    float rise = p.y - SPRING;
    float barrels = min(length(vec2(q.y, rise)), length(vec2(q.x, rise))) - 0.5 * CELL;
    float vault = max(abs(rise - 1.2) - 1.2, -barrels);
    float carved = 0.0;
    float size = CELL;
    for (int i = 0; i < MAX_LEVELS; i++) {
        if (i >= uIterations) {
            break;
        }
        vec2 square = rotate(uTwist * float(i)) * (mod(p.xz + 0.5 * size, size) - 0.5 * size);
        float shaft = -sdRect(square, vec2(size / 6.0));
        if (shaft > vault) {
            vault = shaft;
            carved = float(i + 1);
        }
        size /= 3.0;
    }
    return closest(d, vault, STONE, carved / float(uIterations));
}
#else
#define TOP 3.0
// An endless Menger sponge below the ground plane y = TOP. Level i repeats
// every 2 / 3^i and carves a cross of square tunnels a third as wide as
// the cell; the twist turns each level's lattice against the last.
float sceneDistance(vec3 p) {
    surface = STONE;
    tint = 0.0;
    float d = p.y - TOP;
    vec3 z = p;
    float scale = 1.0;
    for (int i = 0; i < MAX_LEVELS; i++) {
        if (i >= uIterations) {
            break;
        }
        vec3 a = abs(mod(z * scale + 1.0, 2.0) - 1.0);
        float corridor = (min(max(a.x, a.y), min(max(a.y, a.z), max(a.z, a.x))) - 1.0 / 3.0) / scale;
        if (-corridor > d) {
            d = -corridor;
            tint = float(i + 1) / float(uIterations);
        }
        z.xz = rotate(uTwist) * z.xz;
        scale *= 3.0;
    }
    return d;
}
#endif

// Tetrahedral central differences: four evaluations instead of six.
vec3 calcNormal(vec3 p, float h) {
    const vec2 k = vec2(1.0, -1.0);
    return normalize(
        k.xyy * sceneDistance(p + k.xyy * h) +
        k.yyx * sceneDistance(p + k.yyx * h) +
        k.yxy * sceneDistance(p + k.yxy * h) +
        k.xxx * sceneDistance(p + k.xxx * h));
}

// Penumbra from the closest approach of the shadow ray, after Inigo Quilez.
float softShadow(vec3 origin, vec3 direction, float tMin, float tMax) {
    float shade = 1.0;
    float t = tMin;
    for (int i = 0; i < SHADOW_STEPS; i++) {
        float h = sceneDistance(origin + direction * t);
        shade = min(shade, uSoftness * h / t);
        if (shade < 0.001 || t > tMax) {
            break;
        }
        t += clamp(h, 0.01, tMax * 0.1);
    }
    return clamp(shade, 0.0, 1.0);
}

// Compares the field with the distance walked along the normal.
float ambientOcclusion(vec3 p, vec3 n, float radius) {
    float occlusion = 0.0;
    float weight = 1.0;
    for (int i = 1; i <= 5; i++) {
        float h = radius * float(i) / 5.0;
        occlusion += (h - sceneDistance(p + n * h)) * weight;
        weight *= 0.7;
    }
    return clamp(1.0 - 2.5 * occlusion / radius, 0.0, 1.0);
}

// A low sun turns warm and the sky turns to dusk.
vec3 sunColor(vec3 light) {
    return mix(vec3(1.0, 0.42, 0.16), vec3(1.0, 0.93, 0.82), smoothstep(0.02, 0.6, light.y));
}

vec3 horizonColor(vec3 light) {
    return mix(vec3(0.85, 0.42, 0.22), vec3(0.6, 0.68, 0.78), smoothstep(0.0, 0.5, light.y));
}

vec3 zenithColor(vec3 light) {
    return mix(vec3(0.06, 0.08, 0.18), vec3(0.16, 0.3, 0.6), smoothstep(0.0, 0.5, light.y));
}

vec3 fogColor(vec3 rd, vec3 light) {
    return horizonColor(light) + sunColor(light) * 0.25 * pow(max(dot(rd, light), 0.0), 8.0);
}

vec3 background(vec3 rd, vec3 light) {
    float sun = max(dot(rd, light), 0.0);
    vec3 sky = mix(horizonColor(light), zenithColor(light), sqrt(clamp(rd.y, 0.0, 1.0)));
    return sky + sunColor(light) * (20.0 * pow(sun, 1200.0) + 0.25 * pow(sun, 12.0));
}

vec3 surfaceColor(vec3 p, int id, float shade) {
#if SCENE == 0
    if (id == FLOOR) {
        float checker = mod(floor(p.x) + floor(p.z), 2.0);
        return mix(vec3(0.5, 0.46, 0.42), vec3(0.2, 0.18, 0.17), checker);
    }
    if (id == ACCENT) {
        return vec3(0.7, 0.48, 0.22);
    }
    return mix(vec3(0.62, 0.56, 0.48), vec3(0.72, 0.5, 0.3), shade);
#else
    return mix(vec3(0.6, 0.52, 0.42), vec3(0.28, 0.4, 0.44), shade);
#endif
}

vec3 jet(float x) {
    return clamp(1.5 - abs(4.0 * x - vec3(3.0, 2.0, 1.0)), 0.0, 1.0);
}

vec3 acesFilm(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec4 display(vec3 color) {
    return vec4(pow(acesFilm(color), vec3(1.0 / 2.2)), 1.0);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uResolution;
    vec4 viewPoint = uInverseProjection * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec3 rd = normalize(mat3(uCameraWorld) * (viewPoint.xyz / viewPoint.w));
    vec3 ro = uCameraWorld[3].xyz;

    bool hit = false;
    int steps = 0;
    float t = 0.0;
    for (int i = 0; i < MAX_STEPS; i++) {
        if (i >= uMaxSteps) {
            break;
        }
        steps = i + 1;
        float d = sceneDistance(ro + rd * t);
        // Stop once the distance is below the pixel footprint: finer detail
        // could not be resolved anyway.
        if (d < max(uPixelAngle * uDetail * t, 1e-4)) {
            hit = true;
            break;
        }
        t += d * uStepFactor;
        if (t > uFar) {
            break;
        }
    }

    if (uView == 2) {
        gl_FragColor = vec4(jet(float(steps) / float(uMaxSteps)), 1.0);
        return;
    }

    vec3 light = normalize(uLightDirection);
    vec3 haze = fogColor(rd, light);
    if (!hit) {
        // Rays that run out of steps before the draw distance are lost in
        // deep geometry, so they take the fog colour rather than the sky.
        gl_FragColor = uView == 0 ? display(t > uFar ? background(rd, light) : haze) : vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    vec3 position = ro + rd * t;
    float footprint = max(uPixelAngle * uDetail * t, 1e-4);
    sceneDistance(position);
    int id = surface;
    float shade = tint;
    vec3 n = calcNormal(position, footprint);
    vec3 albedo = surfaceColor(position, id, shade);
    float occlusion = mix(1.0, ambientOcclusion(position, n, clamp(0.06 * t, 0.05, 0.6)), uAo);
    float shadow = uShadows ? softShadow(position + n * footprint * 2.0, light, footprint * 4.0, SHADOW_REACH) : 1.0;

    if (uView == 1) {
        gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
        return;
    }
    if (uView == 3) {
        gl_FragColor = vec4(pow(albedo, vec3(1.0 / 2.2)), 1.0);
        return;
    }
    if (uView == 4) {
        gl_FragColor = vec4(vec3(occlusion), 1.0);
        return;
    }
    if (uView == 5) {
        gl_FragColor = vec4(vec3(shadow), 1.0);
        return;
    }

    vec3 sun = sunColor(light) * 3.0;
    float diffuse = max(dot(n, light), 0.0);
    vec3 ambient = mix(horizonColor(light), zenithColor(light), 0.6) * (0.3 + 0.3 * n.y) * occlusion;
    // Sunlit ground lights the undersides of vaults and ledges.
    vec3 bounce = sun * vec3(0.08, 0.07, 0.06) * max(light.y, 0.0) * (0.5 - 0.5 * n.y) * occlusion;
    float specular = pow(max(dot(n, normalize(light - rd)), 0.0), 48.0) * diffuse * shadow;
    vec3 color = albedo * (sun * diffuse * shadow + ambient + bounce) + sun * 0.08 * specular;
    color = mix(color, haze, 1.0 - exp(-uFog * t));
    gl_FragColor = display(color);
}
`;

const renderer = new WebGLRenderer({ antialias: false });
document.body.appendChild(renderer.domElement);
const camera = new PerspectiveCamera(55, 1, 0.01, 100);

const uniforms = {
    uResolution: { value: new Vector2() },
    uCameraWorld: { value: new Matrix4() },
    uInverseProjection: { value: new Matrix4() },
    uPixelAngle: { value: 0 },
    uView: { value: 0 },
    uIterations: { value: 3 },
    uTwist: { value: 0 },
    uMaxSteps: { value: 256 },
    uStepFactor: { value: 0.8 },
    uDetail: { value: 1 },
    uFar: { value: 60 },
    uShadows: { value: true },
    uSoftness: { value: 12 },
    uAo: { value: 1 },
    uFog: { value: 0.03 },
    uLightDirection: { value: new Vector3() },
};
const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    defines: { SCENE: 0 },
    depthTest: false,
    depthWrite: false,
});
// One triangle that covers the screen; the camera is ignored by the shader.
const screenGeometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const screen = new Mesh(screenGeometry, material);
screen.frustumCulled = false;
const screenCamera = new Camera();

const drawingSize = new Vector2();
let pane;
let frame = 0;
let lastTime = 0;
let lastMotion = -Infinity;
let frameMs = 0;
let moving = false;
let flightDistance = 0;
const flightTarget = new Vector3();
let disposed = false;

initPane();
window.addEventListener('resize', resize);
window.addEventListener('pagehide', dispose);
selectScene(params.scene);
resize();

function initPane() {
    pane = new Pane({ title: 'SDF Fractal Architecture' });
    statsTitle.addEventListener('click', toggleStatsPanel);
    pane.addButton({ title: 'Collapse / expand stats' }).on('click', toggleStatsPanel);
    pane.addBinding(params, 'scene', { label: 'Scene', options: sceneOptions }).on('change', ({ value }) => selectScene(value));
    pauseButton = pane.addButton({ title: 'Pause flight' });
    pauseButton.on('click', toggleFlight);
    pane.addBinding(params, 'flightSpeed', { label: 'Flight speed', min: 0, max: 2, step: 0.1 }).on('change', markMotion);
    pane.addBinding(params, 'view', { label: 'View', options: viewOptions }).on('change', markMotion);

    const structureFolder = pane.addFolder({ title: 'Structure' });
    structureFolder.addBinding(params, 'iterations', { label: 'Fold levels', min: 1, max: 6, step: 1 }).on('change', markMotion);
    structureFolder.addBinding(params, 'twist', { label: 'Twist', min: -45, max: 45, step: 0.5 }).on('change', markMotion);

    const marchFolder = pane.addFolder({ title: 'Ray march' });
    marchFolder.addBinding(params, 'maxSteps', { label: 'Max steps', min: 32, max: 512, step: 1 }).on('change', markMotion);
    marchFolder.addBinding(params, 'stepFactor', { label: 'Step factor', min: 0.3, max: 1.2, step: 0.01 }).on('change', markMotion);
    marchFolder.addBinding(params, 'detail', { label: 'Hit size (px)', min: 0.25, max: 8, step: 0.05 }).on('change', markMotion);
    marchFolder.addBinding(params, 'far', { label: 'Draw distance', min: 10, max: 250, step: 1 }).on('change', markMotion);
    marchFolder.addBinding(params, 'maxPixelRatio', { label: 'Max pixel ratio', min: 0.5, max: 2, step: 0.25 }).on('change', markMotion);
    marchFolder.addBinding(params, 'motionScale', { label: 'Motion scale', min: 0.25, max: 1, step: 0.05 }).on('change', markMotion);

    const lightingFolder = pane.addFolder({ title: 'Lighting' });
    lightingFolder.addBinding(params, 'shadows', { label: 'Soft shadows' }).on('change', markMotion);
    lightingFolder.addBinding(params, 'softness', { label: 'Penumbra', min: 2, max: 64, step: 1 }).on('change', markMotion);
    lightingFolder.addBinding(params, 'ao', { label: 'Occlusion', min: 0, max: 1, step: 0.05 }).on('change', markMotion);
    lightingFolder.addBinding(params, 'fog', { label: 'Fog', min: 0, max: 0.15, step: 0.001 }).on('change', markMotion);
    lightingFolder.addBinding(params, 'azimuth', { label: 'Sun azimuth', min: -180, max: 180, step: 1 }).on('change', markMotion);
    lightingFolder.addBinding(params, 'elevation', { label: 'Sun elevation', min: 2, max: 89, step: 1 }).on('change', markMotion);
}

// Each scene is its own shader variant, so a switch recompiles once and
// the march loop carries no branch over the scene.
function selectScene(key) {
    const scene = scenes[key];
    Object.assign(params, scene.settings);
    pane.refresh();
    material.defines.SCENE = scene.id;
    material.needsUpdate = true;
    flightDistance = 0;
    updateFlight(0);
    markMotion();
}

function updateFlight(delta) {
    const { height, speed, pitch } = scenes[params.scene].flight;
    if (!flightPaused) {
        flightDistance += delta * speed * params.flightSpeed;
    }
    camera.position.set(0, height, -flightDistance);
    flightTarget.set(0, height + pitch, camera.position.z - 1);
    camera.lookAt(flightTarget);
}

function toggleFlight() {
    flightPaused = !flightPaused;
    pauseButton.title = flightPaused ? 'Resume flight' : 'Pause flight';
    markMotion();
}

function updateUniforms() {
    camera.updateMatrixWorld();
    renderer.getDrawingBufferSize(drawingSize);
    uniforms.uResolution.value.copy(drawingSize);
    uniforms.uCameraWorld.value.copy(camera.matrixWorld);
    uniforms.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    // Angle covered by one drawing-buffer pixel near the view centre.
    uniforms.uPixelAngle.value = 2 * Math.tan(MathUtils.degToRad(camera.fov) / 2) / camera.zoom / drawingSize.y;
    uniforms.uView.value = params.view;
    uniforms.uIterations.value = params.iterations;
    uniforms.uTwist.value = MathUtils.degToRad(params.twist);
    uniforms.uMaxSteps.value = params.maxSteps;
    uniforms.uStepFactor.value = params.stepFactor;
    uniforms.uDetail.value = params.detail;
    uniforms.uFar.value = params.far;
    uniforms.uShadows.value = params.shadows;
    uniforms.uSoftness.value = params.softness;
    uniforms.uAo.value = params.ao;
    uniforms.uFog.value = params.fog;
    const azimuth = MathUtils.degToRad(params.azimuth);
    const elevation = MathUtils.degToRad(params.elevation);
    uniforms.uLightDirection.value.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
}

function applyPixelRatio() {
    const ratio = Math.min(window.devicePixelRatio, params.maxPixelRatio) * (moving ? params.motionScale : 1);
    if (renderer.getPixelRatio() !== ratio) {
        renderer.setPixelRatio(ratio);
    }
}

function markMotion() {
    lastMotion = performance.now();
    requestRender();
}

function requestRender() {
    if (!frame && !disposed) {
        frame = requestAnimationFrame(render);
    }
}

// Renders on demand. Motion keeps the loop running at the motion scale; once
// nothing has changed for SETTLE_MS, one full-resolution frame ends it.
function render(time) {
    frame = 0;
    const delta = Math.min((time - lastTime) / 1000, MAX_FRAME_SECONDS);
    frameMs = time - lastTime;
    lastTime = time;
    updateFlight(delta);
    if (params.flightSpeed > 0 && !flightPaused) {
        lastMotion = time;
    }
    moving = time - lastMotion < SETTLE_MS;
    applyPixelRatio();
    updateUniforms();
    renderer.render(screen, screenCamera);
    updateStats();
    if (moving) {
        requestRender();
    }
}

function updateStats() {
    const scene = scenes[params.scene];
    statsTitle.textContent = `${statsCollapsed ? '▸' : '▾'} SDF fractal architecture · ${scene.label}`;
    if (statsCollapsed) {
        return;
    }
    const [firstTerm, ...terms] = scene.formula;
    statsBody.textContent = [
        `view       ${viewNames[params.view]}`,
        `buffer     ${drawingSize.x}×${drawingSize.y} · pixel ratio ${renderer.getPixelRatio().toFixed(2)}`,
        `frame      ${moving ? `${frameMs.toFixed(1)} ms · moving` : 'idle · full resolution'}`,
        `structure  ${params.iterations} ${scene.levels} · twist ${params.twist.toFixed(1)}°`,
        `march      ${params.maxSteps} steps · step ${params.stepFactor} · hit ${params.detail} px · far ${params.far}`,
        `flight     ${flightPaused ? 'paused' : `${params.flightSpeed}×`}`,
        `formula    ${firstTerm}`,
        ...terms.map((term) => `           ${term}`),
        `           n = ${params.iterations} fold levels · θ = twist ${params.twist.toFixed(1)}°`,
    ].join('\n');
}

function toggleStatsPanel() {
    statsCollapsed = !statsCollapsed;
    statsBody.hidden = statsCollapsed;
    requestRender();
}

function resize() {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    // Portrait screens zoom out so the view keeps its width.
    camera.zoom = Math.min(camera.aspect, 1);
    camera.updateProjectionMatrix();
    markMotion();
}

function dispose(event) {
    if (event.persisted) {
        return;
    }
    disposed = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    pane.dispose();
    screenGeometry.dispose();
    material.dispose();
    renderer.dispose();
}
