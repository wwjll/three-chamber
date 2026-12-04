import {
    BufferAttribute, BufferGeometry, CircleGeometry, CylinderGeometry, DirectionalLight, DynamicDrawUsage, Fog,
    GridHelper, Group, HemisphereLight, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh,
    LineBasicMaterial, LineLoop, Mesh, MeshBasicMaterial, MeshDepthMaterial, MeshPhysicalMaterial,
    MeshStandardMaterial, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Points,
    PointsMaterial, Raycaster, RingGeometry, Scene, Timer, Vector2, Vector3, WebGLRenderer
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Pane } from 'tweakpane';
import { boxDistance, footprintOf, makeBox, makeStairs, sceneDistance, sceneNormal, segmentHitsBox } from '../extend/roaming/boxes.js';
import { hashCoords, mulberry32 } from '../extend/roaming/random.js';
import { RoamingBoxMesh } from '../extend/roaming/RoamingBoxMesh.js';
import { RoamingMinimap } from '../extend/roaming/RoamingMinimap.js';
import { chunkKey, RoamingWorld } from '../extend/roaming/RoamingWorld.js';

// Remade in three.js from Cartesian Caramel's Blender Geometry Nodes tutorial "How to make the Mini
// Mimic Effect in Blender 3.2" (https://www.youtube.com/watch?v=dtmostVVuv8).
//
// The legs stay stateless like the node tree: anchors are scattered on every surface, each anchor owns
// a leg curve that is mixed toward the core, and the distance from the anchor to the core trims how much
// of that curve is grown. Floor anchors come from hashed grid cells and wall anchors are scattered once
// per face, so both are reproducible. The only per-leg memory is a short fade that retracts legs whose
// straight path to the core gets blocked by a wall.
//
// The world is endless: extend/roaming generates walls, pillars, stairs and low blocks in 16 m chunks
// around the creature from hashed chunk coordinates, and drops chunks it has walked away from.
//
// The core walks on a distance field of the scene. Blending the floor and the boxes with a smooth
// minimum rounds every inner corner, so the core rolls from the floor up a wall and over its top
// instead of stopping at the seam, and turns a flight of stairs into a ramp.

const BG_COLOR = 0xd6d2ca;
const CELL_SIZE = 0.6;
const MAX_ANCHORS_PER_CELL = 6;
// Each tentacle scales the near/far trim distances by up to ±20% so the grown set has a ragged rim.
const REACH_JITTER = 0.2;
const FAR_LIMIT = 5;
// Upper bound on legs and debug dots per frame; the cell window around the core never holds more anchors.
const TENTACLE_CAPACITY = 16384;
const TUBE_RADIAL_SEGMENTS = 6;
const TUBE_LENGTH_SEGMENTS = 40;
const CHUNK_SIZE = 16;
const LOAD_RADIUS = 2;
const BOX_CAPACITY = 4096;
// Features keep this far from chunk borders and this far from each other, so there is always a way through.
const CHUNK_MARGIN = 0.5;
const PASSAGE = 1.5;
const START_CLEARANCE = 5;
// Smooth-minimum radius used for walking; larger values round the floor-to-wall corners more.
const SURFACE_BLEND = 0.6;
// Legs blocked by a wall retract (and regrow when freed) at this rate per second.
const FADE_RATE = 3;
const ARRIVE_DISTANCE = 0.3;
// A press that moves less than this many CSS pixels is a tap; anything longer is an orbit drag.
const TAP_SLOP = 6;
// Below this viewport width the layout is treated as a phone: smaller minimap, folded pane.
const NARROW_WIDTH = 720;
const GOAL_COLOR = 0xe0262b;
const WALL_COLOR = 0x9b948a;
const TALL_WALL_COLOR = 0x857e75;
const STAIR_COLOR = 0xc4b8a4;
const BLOCK_COLOR = 0xb2aca2;
// Vertical box faces as [axis, sign]: the face lies on the min (-1) or max (+1) plane of that axis.
const SIDE_FACES = [[0, -1], [0, 1], [2, -1], [2, 1]];
const CAMERA_OFFSET = new Vector3(0, 5.2, 7.4);
const LIGHT_OFFSET = new Vector3(4, 9, 3);
const UP = new Vector3(0, 1, 0);
const FACING = new Vector3(0, 0, 1);
const ACTIVE_COLOR = [0.55, 0.08, 0.08];
const BLOCKED_COLOR = [0.2, 0.35, 0.75];
const IDLE_COLOR = [0.45, 0.43, 0.4];

const params = {
    mode: 'click',
    maxSpeed: 2.2,
    lookahead: 0.35,
    hover: 0.85,
    follow: true,
    near: 2.3,
    far: 3,
    density: 1,
    rootRadius: 0.06,
    tipRadius: 0.01,
    legHeight: 0.3,
    arch: 0.18,
    noiseAmp: 0.15,
    noiseFreq: 2.5,
    noiseSpeed: 1.2,
    wave: 1.6,
    showAnchors: false,
    showMinimap: true,
};

const uniforms = {
    uCore: { value: new Vector3() },
    uCoreUp: { value: new Vector3(0, 1, 0) },
    uCenter: { value: new Vector3() },
    uTime: { value: 0 },
    uNear: { value: 0 },
    uFar: { value: 0 },
    uReachJitter: { value: REACH_JITTER },
    uRootRadius: { value: 0 },
    uTipRadius: { value: 0 },
    uLegHeight: { value: 0 },
    uArch: { value: 0 },
    uNoiseAmp: { value: 0 },
    uNoiseFreq: { value: 0 },
    uNoiseSpeed: { value: 0 },
    uWave: { value: 0 },
};

const NOISE_GLSL = /* glsl */`
float mimicHash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
}

// Trilinear value noise in [0, 1], cheap enough to evaluate several times per vertex.
float mimicNoise(vec3 p) {
    vec3 cell = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    vec2 e = vec2(1.0, 0.0);
    return mix(
        mix(mix(mimicHash(cell), mimicHash(cell + e.xyy), f.x),
            mix(mimicHash(cell + e.yxy), mimicHash(cell + e.xxy), f.x), f.y),
        mix(mix(mimicHash(cell + e.yyx), mimicHash(cell + e.xyx), f.x),
            mix(mimicHash(cell + e.yxx), mimicHash(cell + e.xxx), f.x), f.y),
        f.z);
}
`;

// The curve parameter u follows the video's Spline Parameter: 0 at the anchor (toe), 1 at the core.
const TENTACLE_GLSL = /* glsl */`
uniform vec3 uCore;
uniform vec3 uCoreUp;
uniform vec3 uCenter;
uniform float uTime;
uniform float uNear;
uniform float uFar;
uniform float uReachJitter;
uniform float uRootRadius;
uniform float uTipRadius;
uniform float uLegHeight;
uniform float uArch;
uniform float uNoiseAmp;
uniform float uNoiseFreq;
uniform float uNoiseSpeed;
uniform float uWave;
attribute vec3 aAnchor;
attribute vec3 aNormal;
// x, y: per-leg random seeds; z: visibility fade driven by the wall occlusion test.
attribute vec3 aSeed;

vec3 mAnchor;
vec3 mNormal;
vec3 mOutward;
vec3 mArch;
float mLegHeight;
float mDistance;

vec3 mimicCurve(float u) {
    // Leg prototype in the anchor frame: a quadratic Bezier that rises off the surface and curls away
    // from the core, so wall legs stand out of the wall the same way floor legs stand up from the floor.
    vec3 legMid = mNormal * mLegHeight;
    vec3 legEnd = mNormal * (1.3 * mLegHeight) + mOutward * (0.6 * mLegHeight);
    vec3 leg = 2.0 * u * (1.0 - u) * legMid + u * u * legEnd;

    // Mix node driven by a ramp of the spline parameter: the toe stays planted, the root joins the core.
    vec3 p = mix(mAnchor + leg, uCore, smoothstep(0.08, 1.0, u));
    p += mArch * (uArch * mDistance * sin(PI * u));

    // Subtracting distance from the time axis makes the wriggle travel outward from the core.
    vec3 q = vec3(u * uNoiseFreq + aSeed.x * 17.0, uTime * uNoiseSpeed - mDistance * uWave, aSeed.x * 5.0);
    vec3 wiggle = vec3(mimicNoise(q), mimicNoise(q + vec3(31.4, 0.0, 7.1)), mimicNoise(q + vec3(-12.7, 0.0, 19.3))) - 0.5;
    // Both ends are masked so the toe stays on its anchor and the root stays inside the core.
    float mask = smoothstep(0.0, 0.3, u) * (1.0 - smoothstep(0.7, 1.0, u));
    return p + wiggle * (2.0 * uNoiseAmp * mask);
}

void mimicTentacle(out vec3 tentaclePosition, out vec3 tentacleNormal, out float u) {
    float reach = 1.0 + uReachJitter * (2.0 * aSeed.x - 1.0);
    mDistance = distance(uCenter, aAnchor);
    // Trim Curve driven by Map Range(distance): fully grown inside near, retracted beyond far.
    float grow = (1.0 - smoothstep(uNear * reach, uFar * reach, mDistance)) * aSeed.z;

    mAnchor = aAnchor;
    mNormal = aNormal;
    // Directions live in the anchor's tangent plane, which is the xz plane for floor anchors.
    vec3 toCore = uCore - aAnchor;
    vec3 inward = toCore - aNormal * dot(toCore, aNormal);
    if (dot(inward, inward) < 1e-8) {
        inward = abs(aNormal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        inward -= aNormal * dot(inward, aNormal);
    }
    inward = normalize(inward);
    vec3 side = cross(inward, aNormal);
    float yaw = (aSeed.y - 0.5) * 2.4;
    mOutward = -(inward * cos(yaw) + side * sin(yaw));
    // Arch away from both the anchor's surface and the core's surface; on the floor both are world up.
    vec3 arch = aNormal + uCoreUp;
    mArch = dot(arch, arch) > 1e-4 ? normalize(arch) : aNormal;
    mLegHeight = uLegHeight * (0.7 + 0.6 * fract(aSeed.x * 7.13 + aSeed.y));

    // The tube grows from the core end: s = 0 at the core, s = 1 at the current tip.
    float s = position.y + 0.5;
    u = 1.0 - s * grow;
    vec3 center = mimicCurve(u);
    vec3 tangent = normalize(mimicCurve(u - 0.01) - center);

    // The frame is built around the axis perpendicular to the anchor-to-core plane, which the curve
    // almost never runs along, so the cross-section does not flip the way a world-up frame would.
    vec3 normal = cross(side, tangent);
    normal = dot(normal, normal) > 1e-6 ? normalize(normal) : normalize(cross(aNormal, tangent));
    // normal x tangent = binormal keeps the cylinder's handedness, so its triangle winding stays front-facing.
    vec3 binormal = cross(normal, tangent);

    float radius = mix(uTipRadius, uRootRadius, pow(u, 0.8));
    // A partially grown tentacle still ends in a point instead of a blunt cut.
    radius *= 1.0 - (1.0 - grow) * smoothstep(0.6, 1.0, s);
    tentacleNormal = normal * position.x + binormal * position.z;
    tentaclePosition = center + tentacleNormal * radius;
}
`;

const statsTitle = document.querySelector('#stats-title');
const statsBody = document.querySelector('#stats-body');
let statsCollapsed = false;
let lastStatsTime = 0;
let frameMs = 16.7;

const renderer = new WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
document.body.appendChild(renderer.domElement);
const canvas = renderer.domElement;

const scene = new Scene();
scene.fog = new Fog(BG_COLOR, 14, 38);
renderer.setClearColor(BG_COLOR, 1);
const pmrem = new PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

const camera = new PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 200);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 2;
controls.maxDistance = 30;

const keyLight = new DirectionalLight(0xfff3e6, 2.4);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
Object.assign(keyLight.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 30 });
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.02;
keyLight.shadow.radius = 2;
scene.add(keyLight, keyLight.target, new HemisphereLight(0xf2f4ff, 0x8a8174, 1.1));

const world = new RoamingWorld({ generate: generateChunk, chunkSize: CHUNK_SIZE, loadRadius: LOAD_RADIUS });
// Bottom-left 2D map of the loaded chunks; it flashes chunks green when they load and red when they unload.
const minimap = new RoamingMinimap(world, { size: minimapSize() });
minimap.canvas.id = 'minimap';
document.body.appendChild(minimap.canvas);
world.update(0, 0);
// The floor plane and grid follow the core in whole grid steps, so the endless floor never ends in view.
const ground = new Mesh(new PlaneGeometry(400, 400), new MeshStandardMaterial({ color: 0xc9c4bb, roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
const grid = new GridHelper(400, 200, 0xaca69c, 0xb9b3a9);
grid.position.y = 0.002;
const boxMesh = new RoamingBoxMesh(BOX_CAPACITY, new MeshStandardMaterial({ roughness: 0.9 }));
boxMesh.castShadow = true;
boxMesh.receiveShadow = true;
boxMesh.sync(world);
scene.add(ground, grid, boxMesh);
const pickTargets = [ground, boxMesh];

const tentacles = createTentacles();
const anchorAttribute = tentacles.geometry.getAttribute('aAnchor');
const normalAttribute = tentacles.geometry.getAttribute('aNormal');
const seedAttribute = tentacles.geometry.getAttribute('aSeed');
const coreMesh = createCore();
scene.add(tentacles, coreMesh);

const anchorDots = createAnchorDots();
const dotPositions = anchorDots.geometry.getAttribute('position');
const dotColors = anchorDots.geometry.getAttribute('color');
const nearRing = createRing(0x7a1d1d);
const farRing = createRing(0x6b665e);
const goalMaterial = new MeshBasicMaterial({
    color: GOAL_COLOR,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
});
const goalMarker = new Group().add(
    new Mesh(new RingGeometry(0.17, 0.25, 40), goalMaterial),
    new Mesh(new CircleGeometry(0.07, 24), goalMaterial)
);
scene.add(anchorDots, nearRing, farRing, goalMarker);

const cells = new Map();
// Anchor id -> { fade, frame }, kept for every in-reach anchor inside the current cell window.
const fades = new Map();
const core = {
    position: new Vector3(),
    velocity: new Vector3(),
    normal: new Vector3(0, 1, 0),
    up: new Vector3(0, 1, 0),
    body: new Vector3(),
    center: new Vector3(),
};
const goal = { point: new Vector3(), normal: new Vector3(0, 1, 0), active: false, fade: 0 };
const press = { id: -1, x: 0, y: 0 };
const pointer = new Vector2();
const raycaster = new Raycaster();
const timer = new Timer();
timer.connect(document);
const counts = { candidates: 0, drawn: 0, blocked: 0 };
// Scratch lists reused every frame: boxes near the core's surface, near the leg segments, around a
// clicked point, and the chunks under the cell window.
const surfaceBoxes = [];
const nearbyBoxes = [];
const goalBoxes = [];
const windowChunks = [];
let frameIndex = 0;
let wanderTime = 0;
let wanderHeading = 0;

const target = new Vector3();
const toGoal = new Vector3();
const steer = new Vector3();
const climb = new Vector3();
const desiredVelocity = new Vector3();
const followDelta = new Vector3();
const segmentStart = [0, 0, 0];
const segmentDelta = [0, 0, 0];
const minimapOverlay = { x: 0, z: 0, heading: null, view: [0, 0], goal: null };
const minimapHeading = [0, 0];
const minimapGoal = [0, 0];

const pane = initPane();
resetState();

// Pointer Events cover mouse, touch, and pen. Only a short press of the primary pointer sets a goal, so
// orbit drags and two-finger pinches are left to OrbitControls.
canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) {
        press.id = -1;
        return;
    }
    Object.assign(press, { id: event.pointerId, x: event.clientX, y: event.clientY });
});
canvas.addEventListener('pointerup', (event) => {
    if (event.pointerId !== press.id) {
        return;
    }
    press.id = -1;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= TAP_SLOP) {
        setGoalFromScreen(event.clientX, event.clientY);
    }
});
canvas.addEventListener('pointercancel', () => {
    press.id = -1;
});
statsTitle.addEventListener('click', toggleStatsPanel);
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    minimap.setSize(minimapSize());
});
renderer.setAnimationLoop(renderFrame);

function renderFrame(timestamp) {
    timer.update(timestamp);
    const deltaSec = timer.getDelta();
    const delta = Math.min(deltaSec, 1 / 20);
    frameMs += (deltaSec * 1000 - frameMs) * 0.1;
    uniforms.uTime.value += delta;

    updateCore(delta);
    world.update(core.position.x, core.position.z);
    boxMesh.sync(world);
    syncUniforms();
    updateTentacles(delta);
    updateFollow(delta);
    updateHelpers(delta);
    controls.update();
    renderer.render(scene, camera);
    updateMinimap(timestamp / 1000);

    if (!statsCollapsed && timestamp - lastStatsTime > 250) {
        lastStatsTime = timestamp;
        updateStats();
    }
}

function setGoalFromScreen(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((clientX - rect.left) / rect.width * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const [hit] = raycaster.intersectObjects(pickTargets, false);
    if (!hit) {
        return;
    }
    goal.point.copy(hit.point);
    // The unblended field gives the exact face normal, so the marker lies flat on floors and walls alike.
    const { x, z } = hit.point;
    world.queryBoxes(x - 0.1, z - 0.1, x + 0.1, z + 0.1, goalBoxes);
    sceneNormal(goalBoxes, hit.point, 0, goal.normal);
    goal.active = true;
    goal.fade = 1;
    if (params.mode !== 'click') {
        params.mode = 'click';
        pane.refresh();
    }
}

// Walks the core along the hover-offset surface of the blended scene distance field.
function updateCore(delta) {
    const { position, velocity, normal, up, body, center } = core;
    desiredVelocity.set(0, 0, 0);
    let hasTarget = true;
    if (params.mode === 'wander') {
        // Drift the heading with two slow sines and aim a few metres ahead at floor level, so the walk
        // never repeats and a wall in the way is climbed rather than avoided.
        wanderTime += delta;
        const t = wanderTime;
        wanderHeading += (0.6 * Math.sin(0.37 * t) + 0.4 * Math.sin(0.11 * t + 1.3)) * delta;
        target.set(position.x + 4 * Math.cos(wanderHeading), params.hover, position.z + 4 * Math.sin(wanderHeading));
    } else if (goal.active) {
        target.copy(goal.point).addScaledVector(goal.normal, params.hover);
    } else {
        hasTarget = false;
    }

    if (hasTarget) {
        toGoal.subVectors(target, position);
        steerAlongSurface(toGoal, normal, steer);
        const distance = steer.length();
        // Arrive at the target, or when nothing tangential is left and the target is only a blend
        // radius off the surface: next to a wall the rounded corner can hold the core slightly off the
        // exact point. A target on another wall straight ahead is far off the surface, so it does not count.
        const settled = distance < ARRIVE_DISTANCE && Math.abs(toGoal.dot(normal)) < SURFACE_BLEND;
        if (params.mode === 'click' && (toGoal.length() < ARRIVE_DISTANCE || settled)) {
            goal.active = false;
        } else if (distance > 1e-4) {
            // Slow down on arrival and cap the speed: a core faster than the legs can reach looks like it floats.
            desiredVelocity.copy(steer).multiplyScalar(Math.min(params.maxSpeed, distance * 2.2) / distance);
        }
    }
    velocity.lerp(desiredVelocity, 1 - Math.exp(-5 * delta));
    position.addScaledVector(velocity, delta);
    settleOnSurface(position, normal);
    velocity.addScaledVector(normal, -velocity.dot(normal));
    up.lerp(normal, 1 - Math.exp(-6 * delta)).normalize();

    const bob = 0.05 * Math.sin(uniforms.uTime.value * 2.3);
    body.copy(position).addScaledVector(up, bob);
    // Measuring growth from a point ahead of the core makes legs reach forward and release behind.
    center.copy(body).addScaledVector(velocity, params.lookahead);
    coreMesh.position.copy(body);
}

// Projects the goal direction onto the surface tangent plane. The projection alone stalls when the goal
// lies mostly along the normal, so the shortfall is made up along the slope:
// - Goal behind the surface (far side of a wall): go uphill and climb over.
// - Goal in front of the surface (another wall facing this one): go downhill, cross the floor and
//   climb the other wall. On flat ground the slope vanishes and so does this term.
// Walking down off a ledge keeps a long projection and is left alone.
function steerAlongSurface(direction, normal, out) {
    const along = direction.dot(normal);
    out.copy(direction).addScaledVector(normal, -along);
    const shortfall = Math.abs(along) - out.length();
    climb.copy(UP).addScaledVector(normal, -normal.y);
    if (shortfall > 0 && climb.lengthSq() > 1e-6) {
        out.addScaledVector(climb.normalize(), along < 0 ? shortfall : -shortfall);
    }
    return out;
}

// Newton-style projection onto the iso-surface at hover distance; the field is close to a true
// distance, so a few steps along the gradient converge. Boxes farther than hover + blend (plus room
// for this frame's step) cannot move that surface, so only those are fetched from the world.
function settleOnSurface(position, normal) {
    const radius = params.hover + SURFACE_BLEND + 1;
    world.queryBoxes(position.x - radius, position.z - radius, position.x + radius, position.z + radius, surfaceBoxes);
    for (let step = 0; step < 3; step++) {
        sceneNormal(surfaceBoxes, position, SURFACE_BLEND, normal);
        position.addScaledVector(normal, params.hover - sceneDistance(surfaceBoxes, position.x, position.y, position.z, SURFACE_BLEND));
    }
    sceneNormal(surfaceBoxes, position, SURFACE_BLEND, normal);
}

function syncUniforms() {
    uniforms.uCore.value.copy(core.body);
    uniforms.uCoreUp.value.copy(core.up);
    uniforms.uCenter.value.copy(core.center);
    uniforms.uNear.value = Math.min(params.near, params.far - 0.1);
    uniforms.uFar.value = params.far;
    uniforms.uRootRadius.value = params.rootRadius;
    uniforms.uTipRadius.value = params.tipRadius;
    uniforms.uLegHeight.value = params.legHeight;
    uniforms.uArch.value = params.arch;
    uniforms.uNoiseAmp.value = params.noiseAmp;
    uniforms.uNoiseFreq.value = params.noiseFreq;
    uniforms.uNoiseSpeed.value = params.noiseSpeed;
    uniforms.uWave.value = params.wave;
}

// CPU side of the effect: gather anchors from the cells around the growth center and drop the ones
// beyond their far distance, like the Delete Geometry step that keeps distant legs out of the mesh.
function updateTentacles(delta) {
    frameIndex++;
    const radius = Math.ceil(params.far * (1 + REACH_JITTER) / CELL_SIZE);
    const { center, body } = core;
    const cellX = Math.floor(center.x / CELL_SIZE);
    const cellZ = Math.floor(center.z / CELL_SIZE);
    // A leg segment runs from an anchor within reach of the center to the body, so it stays inside this radius.
    const segmentReach = params.far * (1 + REACH_JITTER) + body.distanceTo(center);
    world.queryBoxes(center.x - segmentReach, center.z - segmentReach, center.x + segmentReach, center.z + segmentReach, nearbyBoxes);
    let kept = 0;
    for (const box of nearbyBoxes) {
        if (boxDistance(box, center.x, center.y, center.z) < segmentReach) {
            nearbyBoxes[kept++] = box;
        }
    }
    nearbyBoxes.length = kept;
    // Wall anchors live with their chunk; build them for the chunks under the cell window on first use.
    world.chunksInRect((cellX - radius) * CELL_SIZE, (cellZ - radius) * CELL_SIZE,
        (cellX + radius + 1) * CELL_SIZE, (cellZ + radius + 1) * CELL_SIZE, windowChunks);
    for (const chunk of windowChunks) {
        chunk.userData.anchors ??= scatterWallAnchors(chunk);
    }
    Object.assign(counts, { candidates: 0, drawn: 0, blocked: 0 });

    for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
            const cell = getCell(cellX + dx, cellZ + dz);
            visitAnchors(cell.anchors, delta);
            for (const chunk of windowChunks) {
                const wallAnchors = chunk.userData.anchors.get(cell.key);
                if (wallAnchors) {
                    visitAnchors(wallAnchors, delta);
                }
            }
        }
    }
    for (const [id, entry] of fades) {
        if (entry.frame !== frameIndex) {
            fades.delete(id);
        }
    }

    tentacles.count = counts.drawn;
    for (const attribute of [anchorAttribute, normalAttribute, seedAttribute]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, counts.drawn * 3);
        attribute.needsUpdate = true;
    }
    if (params.showAnchors) {
        anchorDots.geometry.setDrawRange(0, counts.candidates);
        dotPositions.needsUpdate = true;
        dotColors.needsUpdate = true;
    }
    pruneCells(cellX, cellZ, radius);
}

function visitAnchors(anchors, delta) {
    const { center } = core;
    const anchorArray = anchorAttribute.array;
    const normalArray = normalAttribute.array;
    const seedArray = seedAttribute.array;
    for (const anchor of anchors) {
        if (anchor.rank >= params.density || counts.candidates >= TENTACLE_CAPACITY) {
            continue;
        }
        const { id, x, y, z, nx, ny, nz } = anchor;
        const reach = params.far * (1 + REACH_JITTER * (2 * anchor.seedA - 1));
        const inReach = (x - center.x) ** 2 + (y - center.y) ** 2 + (z - center.z) ** 2 < reach * reach;
        const blocked = inReach && !canReach(anchor);
        const visible = inReach && !blocked;

        // A first sighting starts settled, so legs entering the trim range grow only through the trim
        // and legs first seen behind a wall stay hidden until their path clears.
        let entry = fades.get(id);
        if (!entry && inReach) {
            entry = { fade: visible ? 1 : 0, frame: 0 };
            fades.set(id, entry);
        }
        if (entry) {
            entry.fade = moveToward(entry.fade, visible ? 1 : 0, delta * FADE_RATE);
            entry.frame = frameIndex;
        }

        if (params.showAnchors) {
            dotPositions.setXYZ(counts.candidates, x + nx * 0.01, y + ny * 0.01, z + nz * 0.01);
            dotColors.setXYZ(counts.candidates, ...(visible ? ACTIVE_COLOR : blocked ? BLOCKED_COLOR : IDLE_COLOR));
        }
        counts.candidates++;
        counts.blocked += blocked ? 1 : 0;
        if (!entry || entry.fade <= 0) {
            continue;
        }
        const offset = counts.drawn * 3;
        anchorArray[offset] = x;
        anchorArray[offset + 1] = y;
        anchorArray[offset + 2] = z;
        normalArray[offset] = nx;
        normalArray[offset + 1] = ny;
        normalArray[offset + 2] = nz;
        seedArray[offset] = anchor.seedA;
        seedArray[offset + 1] = anchor.seedB;
        seedArray[offset + 2] = entry.fade;
        counts.drawn++;
    }
}

// The video's creature only walks on open floor, so it never needs this test. With walls, a leg may
// only attach where the anchor's surface faces the body and the straight path to the body is free;
// otherwise legs would grow through walls from the far side.
function canReach({ x, y, z, nx, ny, nz }) {
    const { body } = core;
    if ((body.x - x) * nx + (body.y - y) * ny + (body.z - z) * nz < 0.05) {
        return false;
    }
    segmentStart[0] = x + nx * 0.02;
    segmentStart[1] = y + ny * 0.02;
    segmentStart[2] = z + nz * 0.02;
    segmentDelta[0] = body.x - segmentStart[0];
    segmentDelta[1] = body.y - segmentStart[1];
    segmentDelta[2] = body.z - segmentStart[2];
    return !nearbyBoxes.some((box) => segmentHitsBox(box, segmentStart, segmentDelta));
}

// Floor anchors are a pure function of the cell coordinates, so cells can be dropped freely and walking
// back regenerates exactly the same anchors. Every cell keeps MAX_ANCHORS_PER_CELL ranked anchors so
// changing the density only adds or removes anchors without reshuffling the others.
function getCell(cellX, cellZ) {
    const key = chunkKey(cellX, cellZ);
    let cell = cells.get(key);
    if (cell) {
        return cell;
    }
    const random = mulberry32(hashCoords(cellX, cellZ));
    const anchors = [];
    for (let rank = 0; rank < MAX_ANCHORS_PER_CELL; rank++) {
        const x = (cellX + random()) * CELL_SIZE;
        const z = (cellZ + random()) * CELL_SIZE;
        // Anchors inside a block footprint sit on its top face.
        const y = world.topHeight(x, z);
        anchors.push({ id: key * MAX_ANCHORS_PER_CELL + rank, x, y, z, nx: 0, ny: 1, nz: 0, rank, seedA: random(), seedB: random() });
    }
    cell = { cellX, cellZ, key, anchors };
    cells.set(key, cell);
    return cell;
}

function pruneCells(cellX, cellZ, radius) {
    if (cells.size < 2 * (2 * radius + 1) ** 2) {
        return;
    }
    for (const [key, cell] of cells) {
        if (Math.max(Math.abs(cell.cellX - cellX), Math.abs(cell.cellZ - cellZ)) > radius + 2) {
            cells.delete(key);
        }
    }
}

// Wall anchors are scattered once per chunk: every vertical face is tiled at CELL_SIZE with the same
// ranked anchors per tile as the floor cells, then bucketed by the floor cell under them so the cell
// window finds them. Anchors past the face edge or covered by a neighbouring box are skipped; all
// random numbers are drawn first so a skipped anchor never shifts the ones after it. The seeds come
// from the chunk coordinates, so a reloaded chunk gets the same anchors and ids.
function scatterWallAnchors(chunk) {
    const buckets = new Map();
    let count = 0;
    chunk.boxes.forEach((box, boxIndex) => {
        const height = box.max[1];
        SIDE_FACES.forEach(([axis, sign], faceIndex) => {
            const across = 2 - axis;
            const span = box.max[across] - box.min[across];
            const plane = sign > 0 ? box.max[axis] : box.min[axis];
            const seed = hashCoords(chunk.chunkX, chunk.chunkZ, boxIndex * 4 + faceIndex);
            for (let tileV = 0; tileV < Math.ceil(height / CELL_SIZE); tileV++) {
                for (let tileU = 0; tileU < Math.ceil(span / CELL_SIZE); tileU++) {
                    const random = mulberry32(hashCoords(tileU, tileV, seed));
                    for (let rank = 0; rank < MAX_ANCHORS_PER_CELL; rank++) {
                        const u = (tileU + random()) * CELL_SIZE;
                        const v = (tileV + random()) * CELL_SIZE;
                        const seedA = random();
                        const seedB = random();
                        const point = [0, v, 0];
                        point[axis] = plane;
                        point[across] = box.min[across] + u;
                        const [x, y, z] = point;
                        const nx = axis === 0 ? sign : 0;
                        const nz = axis === 2 ? sign : 0;
                        if (u > span || v > height || world.isInside(x + nx * 0.02, y, z + nz * 0.02)) {
                            continue;
                        }
                        count++;
                        const key = chunkKey(Math.floor(x / CELL_SIZE), Math.floor(z / CELL_SIZE));
                        const bucket = buckets.get(key) ?? [];
                        // Negative ids keep wall anchors apart from floor anchors; the chunk key keeps
                        // them unique across chunks (chunk keys stay below 2^32, counts below 2^20).
                        bucket.push({ id: -(chunk.key * 1048576 + count), x, y, z, nx, ny: 0, nz, rank, seedA, seedB });
                        buckets.set(key, bucket);
                    }
                }
            }
        });
    });
    chunk.userData.anchorCount = count;
    return buckets;
}

function updateFollow(delta) {
    keyLight.position.copy(core.body).add(LIGHT_OFFSET);
    keyLight.target.position.copy(core.body);
    const gridStep = 2;
    ground.position.set(Math.round(core.position.x / gridStep) * gridStep, 0, Math.round(core.position.z / gridStep) * gridStep);
    grid.position.set(ground.position.x, grid.position.y, ground.position.z);
    if (!params.follow) {
        return;
    }
    followDelta.copy(core.position)
        .addScaledVector(core.up, 0.4 - params.hover)
        .sub(controls.target)
        .multiplyScalar(1 - Math.exp(-3 * delta));
    controls.target.add(followDelta);
    camera.position.add(followDelta);
}

function updateHelpers(delta) {
    goal.fade = goal.active ? 1 : moveToward(goal.fade, 0, delta * 1.5);
    goalMarker.visible = goal.fade > 0;
    if (goalMarker.visible) {
        goalMarker.position.copy(goal.point).addScaledVector(goal.normal, 0.012);
        goalMarker.quaternion.setFromUnitVectors(FACING, goal.normal);
        // Pulse while the core is on its way, then widen and fade out once it arrives.
        goalMarker.scale.setScalar(goal.active ? 1 + 0.12 * Math.sin(uniforms.uTime.value * 6) : 1.6 - 0.6 * goal.fade);
        goalMaterial.opacity = 0.9 * goal.fade;
    }

    anchorDots.visible = params.showAnchors;
    for (const [ring, distance] of [[nearRing, uniforms.uNear.value], [farRing, params.far]]) {
        ring.visible = params.showAnchors;
        ring.position.copy(core.center).addScaledVector(core.up, 0.02 - params.hover);
        ring.quaternion.setFromUnitVectors(UP, core.up);
        ring.scale.setScalar(distance);
    }
}

function updateMinimap(time) {
    const { position, velocity } = core;
    minimapOverlay.x = position.x;
    minimapOverlay.z = position.z;
    minimapHeading[0] = velocity.x;
    minimapHeading[1] = velocity.z;
    // Hide the arrow while the core idles, so tiny settling motion does not spin it.
    minimapOverlay.heading = Math.hypot(velocity.x, velocity.z) > 0.1 ? minimapHeading : null;
    minimapOverlay.view[0] = controls.target.x - camera.position.x;
    minimapOverlay.view[1] = controls.target.z - camera.position.z;
    minimapGoal[0] = goal.point.x;
    minimapGoal[1] = goal.point.z;
    minimapOverlay.goal = goal.active ? minimapGoal : null;
    minimap.update(time, minimapOverlay);
}

function minimapSize() {
    return window.innerWidth < NARROW_WIDTH ? 136 : 200;
}

function createTentacles() {
    const geometry = new CylinderGeometry(1, 1, 1, TUBE_RADIAL_SEGMENTS, TUBE_LENGTH_SEGMENTS, true);
    geometry.deleteAttribute('uv');
    for (const name of ['aAnchor', 'aNormal', 'aSeed']) {
        geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(TENTACLE_CAPACITY * 3), 3).setUsage(DynamicDrawUsage));
    }

    const material = new MeshPhysicalMaterial({
        color: 0x0b0a0c,
        roughness: 0.32,
        clearcoat: 1,
        clearcoatRoughness: 0.12,
    });
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${NOISE_GLSL}\n${TENTACLE_GLSL}\nvarying float vMimicU;\nvarying float vMimicSeed;`)
            .replace('#include <beginnormal_vertex>', /* glsl */`
                vec3 mimicPosition;
                vec3 objectNormal;
                mimicTentacle(mimicPosition, objectNormal, vMimicU);
                vMimicSeed = aSeed.x;`)
            .replace('#include <begin_vertex>', 'vec3 transformed = mimicPosition;');
        // Wet streaks along each tentacle, standing in for the video's gradientX + random roughness noise.
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying float vMimicU;\nvarying float vMimicSeed;')
            .replace('#include <roughnessmap_fragment>', /* glsl */`
                #include <roughnessmap_fragment>
                float mimicStreak = 0.5 + 0.5 * sin(vMimicU * 46.0 + vMimicSeed * 61.0 + 2.0 * sin(vMimicU * 11.0 + vMimicSeed * 23.0));
                roughnessFactor *= mix(0.45, 1.6, mimicStreak);`);
    };
    material.customProgramCacheKey = () => 'mimic-tentacle';

    // Shadows need the same displaced curve, otherwise they would be cast by the undeformed cylinders.
    const depthMaterial = new MeshDepthMaterial();
    depthMaterial.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${NOISE_GLSL}\n${TENTACLE_GLSL}`)
            .replace('#include <begin_vertex>', /* glsl */`
                vec3 transformed;
                vec3 mimicNormal;
                float mimicU;
                mimicTentacle(transformed, mimicNormal, mimicU);`);
    };
    depthMaterial.customProgramCacheKey = () => 'mimic-tentacle-depth';

    const mesh = new InstancedMesh(geometry, material, TENTACLE_CAPACITY);
    mesh.customDepthMaterial = depthMaterial;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Vertices are placed in world space by the shader, so the cylinder bounds mean nothing.
    mesh.frustumCulled = false;
    mesh.count = 0;
    return mesh;
}

function createCore() {
    const material = new MeshPhysicalMaterial({
        color: 0x0b0a0c,
        roughness: 0.28,
        clearcoat: 1,
        clearcoatRoughness: 0.1,
    });
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = uniforms.uTime;
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\nuniform float uTime;\n${NOISE_GLSL}`)
            .replace('#include <begin_vertex>', /* glsl */`
                float mimicBulge = mimicNoise(position * 4.0 + vec3(0.0, uTime * 0.9, 0.0)) - 0.5;
                vec3 transformed = position + normal * (0.14 * mimicBulge);`);
    };
    material.customProgramCacheKey = () => 'mimic-core';
    const mesh = new Mesh(new IcosahedronGeometry(0.3, 6), material);
    mesh.castShadow = true;
    return mesh;
}

// Chunk recipe for the roaming world: two to four features (walls of mixed heights, pillars, stairs
// up to a landing, sometimes with a wall to climb further) plus a few low blocks. A feature is kept
// only if it stays inside the chunk margin, leaves a passage to the others and clears the start.
function generateChunk({ minX, minZ, size, random }) {
    const boxes = [];
    const footprints = [];
    const range = (low, high) => low + random() * (high - low);
    const tryPlace = (feature) => {
        const [x0, z0, x1, z1] = footprintOf(feature);
        const inside = x0 >= minX + CHUNK_MARGIN && x1 <= minX + size - CHUNK_MARGIN
            && z0 >= minZ + CHUNK_MARGIN && z1 <= minZ + size - CHUNK_MARGIN;
        const startDistance = Math.hypot(Math.max(x0, 0, -x1), Math.max(z0, 0, -z1));
        const free = footprints.every(([a0, b0, a1, b1]) => x0 > a1 + PASSAGE || x1 < a0 - PASSAGE || z0 > b1 + PASSAGE || z1 < b0 - PASSAGE);
        if (inside && free && startDistance > START_CLEARANCE) {
            boxes.push(...feature);
            footprints.push([x0, z0, x1, z1]);
            return true;
        }
        return false;
    };

    const featureCount = 2 + Math.floor(random() * 3);
    for (let attempt = 0, placed = 0; attempt < featureCount * 6 && placed < featureCount; attempt++) {
        const x = minX + random() * size;
        const z = minZ + random() * size;
        const kind = random();
        let feature;
        if (kind < 0.45) {
            // One wall in five is tall enough to dwarf the creature.
            const tall = random() < 0.2;
            const height = tall ? range(5, 8) : random() < 0.5 ? range(2.5, 4.5) : range(1.2, 2.5);
            feature = [makeWallBox(x, z, random() < 0.5 ? 0 : 2, range(4, 11), range(0.35, 0.6), height, tall ? TALL_WALL_COLOR : WALL_COLOR)];
        } else if (kind < 0.6) {
            const side = range(1, 1.6);
            feature = [makeBox(x - side / 2, 0, z - side / 2, x + side / 2, range(2.5, 6), z + side / 2, TALL_WALL_COLOR)];
        } else {
            const axis = random() < 0.5 ? 0 : 2;
            const sign = random() < 0.5 ? -1 : 1;
            const stairs = { x, z, axis, sign, width: range(1.4, 2.4), steps: 5 + Math.floor(random() * 6), rise: range(0.28, 0.4), run: range(0.55, 0.75), landing: range(1.5, 3), color: STAIR_COLOR };
            feature = makeStairs(stairs);
            if (random() < 0.4) {
                // A wall across the far end of the landing, so the flight leads on to a climb.
                const along = stairs.steps * stairs.run + stairs.landing + 0.2;
                const wallX = axis === 0 ? x + sign * along : x;
                const wallZ = axis === 2 ? z + sign * along : z;
                feature.push(makeWallBox(wallX, wallZ, 2 - axis, stairs.width + 2, 0.4, stairs.steps * stairs.rise + range(1.2, 3), WALL_COLOR));
            }
        }
        placed += tryPlace(feature) ? 1 : 0;
    }

    const blockCount = 3 + Math.floor(random() * 4);
    for (let attempt = 0, placed = 0; attempt < blockCount * 4 && placed < blockCount; attempt++) {
        const x = minX + random() * size;
        const z = minZ + random() * size;
        const halfWidth = range(0.4, 1.6);
        const halfDepth = range(0.4, 1.6);
        placed += tryPlace([makeBox(x - halfWidth, 0, z - halfDepth, x + halfWidth, range(0.15, 0.75), z + halfDepth, BLOCK_COLOR)]) ? 1 : 0;
    }
    return boxes;
}

// A wall centred on (x, z) that runs along `axis` (0 for x, 2 for z).
function makeWallBox(x, z, axis, length, thickness, height, color) {
    const halfX = (axis === 0 ? length : thickness) / 2;
    const halfZ = (axis === 2 ? length : thickness) / 2;
    return makeBox(x - halfX, 0, z - halfZ, x + halfX, height, z + halfZ, color);
}

function createAnchorDots() {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(TENTACLE_CAPACITY * 3), 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(TENTACLE_CAPACITY * 3), 3).setUsage(DynamicDrawUsage));
    const points = new Points(geometry, new PointsMaterial({ size: 4, sizeAttenuation: false, vertexColors: true }));
    points.frustumCulled = false;
    return points;
}

function createRing(color) {
    const vertices = [];
    for (let index = 0; index < 96; index++) {
        const angle = index / 96 * Math.PI * 2;
        vertices.push(Math.cos(angle), 0, Math.sin(angle));
    }
    const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3));
    return new LineLoop(geometry, new LineBasicMaterial({ color }));
}

function moveToward(value, goalValue, step) {
    return value < goalValue ? Math.min(value + step, goalValue) : Math.max(value - step, goalValue);
}

function resetState() {
    world.update(0, 0);
    core.position.set(0, params.hover, 0);
    core.velocity.set(0, 0, 0);
    settleOnSurface(core.position, core.normal);
    core.up.copy(core.normal);
    core.body.copy(core.position);
    core.center.copy(core.position);
    goal.active = false;
    goal.fade = 0;
    fades.clear();
    wanderTime = 0;
    wanderHeading = 0;
    uniforms.uTime.value = 0;
    controls.target.set(0, 0.4, 0);
    camera.position.copy(controls.target).add(CAMERA_OFFSET);
    controls.update();
}

function initPane() {
    // Start folded on phone-sized screens so the panel does not cover the scene.
    const pane = new Pane({ title: 'Mimic Roaming', expanded: window.innerWidth >= NARROW_WIDTH });
    pane.addButton({ title: 'Collapse / expand stats' }).on('click', toggleStatsPanel);
    pane.addButton({ title: 'Reset' }).on('click', resetState);

    const motion = pane.addFolder({ title: 'Motion' });
    motion.addBinding(params, 'mode', { label: 'Mode', options: { 'Click to move': 'click', Wander: 'wander' } }).on('change', () => {
        goal.active = false;
    });
    motion.addBinding(params, 'maxSpeed', { label: 'Max speed', min: 0.5, max: 5, step: 0.1 });
    motion.addBinding(params, 'lookahead', { label: 'Lookahead (s)', min: 0, max: 1, step: 0.05 });
    motion.addBinding(params, 'hover', { label: 'Hover height', min: 0.4, max: 1.6, step: 0.05 });
    motion.addBinding(params, 'follow', { label: 'Camera follow' });

    const growth = pane.addFolder({ title: 'Growth (trim by distance)' });
    growth.addBinding(params, 'near', { label: 'Near', min: 0.2, max: 4, step: 0.05 });
    growth.addBinding(params, 'far', { label: 'Far', min: 1, max: FAR_LIMIT, step: 0.05 });
    growth.addBinding(params, 'density', { label: 'Anchors / cell', min: 1, max: MAX_ANCHORS_PER_CELL, step: 1 });

    const shape = pane.addFolder({ title: 'Shape' });
    shape.addBinding(params, 'rootRadius', { label: 'Root radius', min: 0.01, max: 0.15, step: 0.005 });
    shape.addBinding(params, 'tipRadius', { label: 'Tip radius', min: 0.001, max: 0.05, step: 0.001 });
    shape.addBinding(params, 'legHeight', { label: 'Leg height', min: 0, max: 1.2, step: 0.05 });
    shape.addBinding(params, 'arch', { label: 'Arch', min: 0, max: 0.4, step: 0.01 });

    const noise = pane.addFolder({ title: 'Noise' });
    noise.addBinding(params, 'noiseAmp', { label: 'Amplitude', min: 0, max: 0.8, step: 0.01 });
    noise.addBinding(params, 'noiseFreq', { label: 'Frequency', min: 0.5, max: 8, step: 0.1 });
    noise.addBinding(params, 'noiseSpeed', { label: 'Speed', min: 0, max: 4, step: 0.05 });
    noise.addBinding(params, 'wave', { label: 'Outward wave', min: 0, max: 5, step: 0.05 });

    const debug = pane.addFolder({ title: 'Debug' });
    debug.addBinding(params, 'showAnchors', { label: 'Anchors & ranges' });
    debug.addBinding(params, 'showMinimap', { label: 'Chunk minimap' }).on('change', ({ value }) => {
        minimap.canvas.hidden = !value;
    });
    return pane;
}

function updateStats() {
    const { normal, position, velocity } = core;
    const surface = normal.y > 0.7 ? (world.topHeight(position.x, position.z) > 0 ? 'block top' : 'floor') : 'wall';
    const status = params.mode === 'wander' ? 'wander' : `click to move · ${goal.active ? 'walking to the red mark' : 'waiting for a tap'}`;
    const vertexCount = tentacles.geometry.getAttribute('position').count;
    const format = (value) => value.toLocaleString('en-US');
    const lines = [
        `mode       ${status}`,
        `surface    ${surface} · height ${position.y.toFixed(2)} m · speed ${velocity.length().toFixed(2)} / ${params.maxSpeed.toFixed(1)}`,
        `tentacles  ${format(counts.drawn)} instances · ${format(counts.blocked)} blocked by walls · ${format(counts.candidates)} anchors nearby`,
        `anchors    ${cells.size} floor cells cached · ${format(wallAnchorCount())} on nearby walls · ${params.density} per cell`,
        `world      chunk ${world.focusX}, ${world.focusZ} · ${world.chunks.size} chunks · ${format(world.boxCount)} boxes`,
        `trim       near ${uniforms.uNear.value.toFixed(2)} · far ${params.far.toFixed(2)} (±${REACH_JITTER * 100}% per leg)`,
        `geometry   ${format(vertexCount * counts.drawn)} vertices (${vertexCount} × ${format(counts.drawn)}) · 2 draw calls (main + shadow)`,
        `frame      ${frameMs.toFixed(1)} ms`,
    ];
    statsBody.textContent = lines.join('\n');
}

function toggleStatsPanel() {
    statsCollapsed = !statsCollapsed;
    statsBody.hidden = statsCollapsed;
    statsTitle.textContent = `${statsCollapsed ? '▸' : '▾'} Mimic Roaming`;
    if (!statsCollapsed) {
        updateStats();
    }
}

function wallAnchorCount() {
    return windowChunks.reduce((sum, chunk) => sum + chunk.userData.anchorCount, 0);
}
