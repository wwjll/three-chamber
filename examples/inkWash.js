// Ink wash (shui-mo) scenes rendered through InkWashPass. Shading bands
// stand in for the "five shades of ink", world-anchored noise draws texture
// strokes and dry-brush lines, ground mist leaves the feet of things as blank
// paper, and the ink bleeds into a procedural rice paper. Palettes add
// cinnabar accents, light crimson (qianjiang) washes or blue-green (qinglu)
// mineral colour under the ink, and scene colour lays the models' own hues
// over them.
// Online scenes load on demand; the procedural shan shui is built locally and
// is the fallback when a model cannot be loaded.
// Inspired by Bennett Poh's "Forgotten Colors: Capturing Sumi-e in 3D":
// https://bentobaux.github.io/posts/forgotten-colors-capturing-sumi-e-in-3d
// Models: Littlest Tokyo by Glen Fox (CC BY 4.0) and Stork from "ROME" by
// mirada, both from the three.js examples.
import {
    AnimationMixer,
    Box3,
    CatmullRomCurve3,
    ConeGeometry,
    CylinderGeometry,
    DoubleSide,
    Group,
    IcosahedronGeometry,
    MathUtils,
    Mesh,
    PerspectiveCamera,
    PlaneGeometry,
    Quaternion,
    Raycaster,
    Scene,
    SphereGeometry,
    TubeGeometry,
    Vector2,
    Vector3,
    WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Pane } from 'tweakpane';
import { InkPalette, InkPigment, InkWashPass } from '../extend/tools/InkWashPass.js';
import { hashCoords, mulberry32 } from '../extend/roaming/random.js';

const MAX_FRAME_SECONDS = 0.1;
const MODEL_PATH = 'https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/models/gltf/';
const DRACO_PATH = 'https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/jsm/libs/draco/gltf/';
const FALLBACK_SCENE = 'shanShui';
// Each scene frames its own camera, light and mist; switching applies them.
// Online scenes name their loader; the procedural scene is built up front.
const scenePresets = {
    tokyo: {
        label: 'Littlest Tokyo',
        load: loadTokyo,
        camera: [30, 22, 46],
        target: [0, 15, 0],
        distance: [16, 90],
        azimuth: [-Infinity, Infinity],
        maxPolar: 1.5,
        settings: {
            azimuth: 40, elevation: 40, mistTop: 4, cloudHeight: 30, cloudThickness: 0, mistDensity: 0.003, mistClear: 60,
        },
    },
    shanShui: {
        label: 'Shan shui (procedural)',
        camera: [0, 5, 28],
        target: [0, 12, -25],
        distance: [14, 60],
        azimuth: [-0.9, 0.9],
        // The target floats among the peaks, so the camera may sit a little
        // below it; at the far limit this still keeps the camera above the
        // water.
        maxPolar: Math.PI / 2 + 0.16,
        settings: {
            azimuth: 65, elevation: 35, mistTop: 13, cloudHeight: 21, cloudThickness: 4, mistDensity: 0.0045, mistClear: 24,
        },
    },
};
const sceneOptions = Object.fromEntries(Object.entries(scenePresets).map(([key, { label }]) => [label, key]));
const viewOptions = {
    Final: 0,
    'Wash tones': 1,
    Lines: 2,
    Mist: 3,
    'Raw ink layer': 4,
    Pigment: 5,
};
const viewNames = Object.fromEntries(Object.entries(viewOptions).map(([name, value]) => [value, name]));
const paletteOptions = {
    Ink: InkPalette.INK,
    'Ink with accents': InkPalette.ACCENTS,
    'Light crimson': InkPalette.LIGHT_CRIMSON,
    'Blue-green': InkPalette.BLUE_GREEN,
};
const paletteNames = Object.fromEntries(Object.entries(paletteOptions).map(([name, value]) => [value, name]));
const params = {
    scene: 'tokyo',
    view: 0,
    palette: InkPalette.INK,
    sceneColor: 0,
    animate: true,
    levels: 4,
    density: 1,
    lineWidth: 1.8,
    dryBrush: 0.25,
    bleed: 3,
    mistDensity: 0.0045,
    mistBase: 0,
    mistTop: 13,
    mistClear: 24,
    cloudHeight: 21,
    cloudThickness: 4,
    drift: true,
    driftSpeed: 0.08,
    grain: 0.6,
    azimuth: 65,
    elevation: 35,
    paper: '#efe7d6',
    ink: '#1c1b1f',
};
const statsTitle = document.querySelector('#stats-title');
const statsBody = document.querySelector('#stats-body');
let statsCollapsed = false;

const camera = new PerspectiveCamera(50, 1, 0.5, 600);
const scene = new Scene();
const renderer = new WebGLRenderer();
document.body.appendChild(renderer.domElement);
const inkWash = new InkWashPass();
const dracoLoader = new DRACOLoader().setDecoderPath(DRACO_PATH);
const gltfLoader = new GLTFLoader().setDRACOLoader(dracoLoader);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enablePan = false;
controls.enableDamping = true;

// Albedo colours give scene colour something to lay down on the procedural
// scene too.
const materials = {
    far: inkWash.createMaterial({
        tone: 0.85, contrast: 0.6, cun: 0.2, cunScale: [0.1, 0.03, 0.1], line: 0.7, wet: 1, pigment: InkPigment.FAR, color: 0x5b6f80,
    }),
    peak: inkWash.createMaterial({
        tone: 0.95, cun: 0.5, cunScale: [0.3, 0.05, 0.3], moss: 0.9, mossScale: 0.8, wet: 0.6, pigment: InkPigment.ROCK, color: 0x6f8a62,
    }),
    rock: inkWash.createMaterial({
        tone: 0.95, cun: 0.55, cunScale: [0.9, 0.16, 0.9], moss: 1, mossScale: 2.2, wet: 0.4, pigment: InkPigment.ROCK, color: 0x8a7458,
    }),
    trunk: inkWash.createMaterial({
        tone: 0.85, contrast: 0.5, cun: 0.45, cunScale: [5, 0.8, 5], wet: 0.3, pigment: InkPigment.WOOD, color: 0x6b4a32,
    }),
    needles: inkWash.createMaterial({
        tone: 1, contrast: 0.45, cun: 0.35, cunScale: [3, 3, 3], wet: 0.8, pigment: InkPigment.FOLIAGE, color: 0x3f6a3a,
    }),
    boat: inkWash.createMaterial({
        tone: 0.95, contrast: 0.3, cun: 0, wet: 0.3, doubleSided: true, pigment: InkPigment.WOOD, color: 0x7a5636,
    }),
    accent: inkWash.createMaterial({
        tone: 0.8, contrast: 0.5, cun: 0.3, cunScale: [4, 4, 4], wet: 0.9, pigment: InkPigment.ACCENT, color: 0xb8321e,
    }),
    water: inkWash.createMaterial({
        tone: 0, cun: 0.3, cunScale: [0.04, 1, 0.9], line: 0, wet: 1, pigment: InkPigment.WATER, color: 0x6f95a0,
    }),
};
const lightDirection = new Vector3();
const drawingSize = new Vector2();
// Built scenes by key, or the promise of one still loading.
const worlds = new Map();
let activeWorld;
let sceneStatus = '';
let sceneNotice = '';
let sceneRequest = 0;
let pane;
let captures = 0;
let dirty = true;
let frame = 0;
let lastTime = 0;
let mistTime = 0;
let disposed = false;

initPane();
controls.addEventListener('change', invalidateSurface);
window.addEventListener('resize', resize);
window.addEventListener('pagehide', dispose);
worlds.set(FALLBACK_SCENE, buildLandscape());
activateWorld(FALLBACK_SCENE);
resize();
showScene(params.scene);

function initPane() {
    pane = new Pane({ title: 'Ink Wash' });
    statsTitle.addEventListener('click', toggleStatsPanel);
    pane.addButton({ title: 'Collapse / expand stats' }).on('click', toggleStatsPanel);
    pane.addBinding(params, 'scene', { label: 'Scene', options: sceneOptions }).on('change', ({ value }) => showScene(value));
    pane.addBinding(params, 'view', { label: 'View', options: viewOptions }).on('change', requestRender);
    pane.addBinding(params, 'palette', { label: 'Palette', options: paletteOptions }).on('change', invalidateSurface);
    pane.addBinding(params, 'sceneColor', { label: 'Scene colour', min: 0, max: 1, step: 0.05 }).on('change', invalidateSurface);
    pane.addBinding(params, 'animate', { label: 'Animate' }).on('change', requestRender);

    const inkFolder = pane.addFolder({ title: 'Ink' });
    inkFolder.addBinding(params, 'levels', { label: 'Ink shades', min: 2, max: 6, step: 1 }).on('change', invalidateSurface);
    inkFolder.addBinding(params, 'density', { label: 'Density', min: 0.4, max: 1.6, step: 0.05 }).on('change', invalidateSurface);
    inkFolder.addBinding(params, 'lineWidth', { label: 'Line width', min: 0.5, max: 4, step: 0.1 }).on('change', requestRender);
    inkFolder.addBinding(params, 'dryBrush', { label: 'Dry brush', min: 0, max: 0.9, step: 0.05 }).on('change', requestRender);
    inkFolder.addBinding(params, 'bleed', { label: 'Bleed', min: 0, max: 10, step: 0.5 }).on('change', requestRender);

    const mistFolder = pane.addFolder({ title: 'Mist' });
    mistFolder.addBinding(params, 'mistTop', { label: 'Mist height', min: 0, max: 30, step: 0.5 }).on('change', requestRender);
    mistFolder.addBinding(params, 'cloudHeight', { label: 'Cloud belt', min: 5, max: 45, step: 0.5 }).on('change', requestRender);
    mistFolder.addBinding(params, 'cloudThickness', { label: 'Belt depth', min: 0, max: 12, step: 0.5 }).on('change', requestRender);
    mistFolder.addBinding(params, 'mistDensity', { label: 'Haze', min: 0, max: 0.02, step: 0.0005 }).on('change', requestRender);
    mistFolder.addBinding(params, 'mistClear', { label: 'Clear range', min: 0, max: 60, step: 1 }).on('change', requestRender);
    mistFolder.addBinding(params, 'drift', { label: 'Drift' }).on('change', requestRender);
    mistFolder.addBinding(params, 'driftSpeed', { label: 'Drift speed', min: 0, max: 0.4, step: 0.01 });

    const paperFolder = pane.addFolder({ title: 'Paper and light' });
    paperFolder.addBinding(params, 'grain', { label: 'Paper grain', min: 0, max: 1, step: 0.05 }).on('change', requestRender);
    paperFolder.addBinding(params, 'paper', { label: 'Paper', view: 'color' }).on('change', requestRender);
    paperFolder.addBinding(params, 'ink', { label: 'Ink', view: 'color' }).on('change', requestRender);
    paperFolder.addBinding(params, 'azimuth', { label: 'Light azimuth', min: -180, max: 180, step: 1 }).on('change', invalidateSurface);
    paperFolder.addBinding(params, 'elevation', { label: 'Light elevation', min: 5, max: 85, step: 1 }).on('change', invalidateSurface);
}

// Smooth value noise for vertex displacement, deterministic per seed.
function latticeValue(x, y, z) {
    let hash = hashCoords(x, y, z);
    hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
    hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39);
    return ((hash ^ (hash >>> 15)) >>> 0) / 4294967296;
}

function valueNoise(x, y, z) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const [u, v, w] = [x - ix, y - iy, z - iz].map((f) => f * f * (3 - 2 * f));
    const lerp = MathUtils.lerp;
    const corner = (dx, dy, dz) => latticeValue(ix + dx, iy + dy, iz + dz);
    return lerp(
        lerp(lerp(corner(0, 0, 0), corner(1, 0, 0), u), lerp(corner(0, 1, 0), corner(1, 1, 0), u), v),
        lerp(lerp(corner(0, 0, 1), corner(1, 0, 1), u), lerp(corner(0, 1, 1), corner(1, 1, 1), u), v),
        w,
    );
}

function fbm(x, y, z) {
    let sum = 0;
    let amplitude = 0.5;
    for (let octave = 0; octave < 4; octave++) {
        sum += amplitude * valueNoise(x, y, z);
        x = x * 2.03 + 17.1;
        y = y * 2.03 + 17.1;
        z = z * 2.03 + 17.1;
        amplitude *= 0.5;
    }
    return sum / 0.9375;
}

// A lumpy blob used for needle and leaf tufts.
function createTuftGeometry(seed) {
    const tuft = new IcosahedronGeometry(1, 2);
    const position = tuft.attributes.position;
    const vertex = new Vector3();
    for (let index = 0; index < position.count; index++) {
        vertex.fromBufferAttribute(position, index);
        vertex.multiplyScalar(0.7 + 0.6 * fbm(vertex.x * 2.5 + seed, vertex.y * 2.5, vertex.z * 2.5));
        position.setXYZ(index, vertex.x, vertex.y, vertex.z);
    }
    tuft.computeVertexNormals();
    return tuft;
}

// A peak is an open cone whose radius follows a dome profile, roughened by
// noise and cut by gullies that run down the slope. Because the displacement
// depends only on the original position, vertices merged across the seam stay
// together.
function createPeak({ x, z, radius, height, seed, lean = 0, ridges = 7, roughness = 0.35 }, material) {
    const cone = new ConeGeometry(1, 1, 128, 64, true);
    cone.deleteAttribute('normal');
    cone.deleteAttribute('uv');
    const geometry = mergeVertices(cone);
    cone.dispose();
    const position = geometry.attributes.position;
    for (let index = 0; index < position.count; index++) {
        const t = position.getY(index) + 0.5;
        const angle = Math.atan2(position.getZ(index), position.getX(index));
        const ring = [Math.cos(angle), Math.sin(angle)];
        const noise = fbm(ring[0] * 1.6 + seed, t * 5, ring[1] * 1.6 - seed);
        const gully = Math.abs(Math.sin(angle * ridges * 0.5 + noise * 4 + t * 2));
        // A dome profile rounds the summit; the sine adds stacked ledges.
        const profile = Math.pow(1 - Math.pow(t, 2.2), 0.5) * (1 - 0.45 * t) * (1 + 0.12 * Math.sin(t * 11 + seed));
        const r = radius * profile * (1 + roughness * (noise - 0.5) * 2 + 0.16 * Math.sqrt(gully));
        // The axis wanders with height so the peak twists instead of
        // standing as a straight cone.
        const wanderX = (fbm(seed, t * 2.5, 3.3) - 0.5) * radius * 0.8 * t;
        const wanderZ = (fbm(seed, t * 2.5, 9.1) - 0.5) * radius * 0.8 * t;
        position.setXYZ(index, ring[0] * r + lean * t * t * height + wanderX, (t - 0.04) * height, ring[1] * r + wanderZ);
    }
    geometry.computeVertexNormals();
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, 0, z);
    return mesh;
}

// A tube along a curve whose radius shrinks linearly to tip times the base.
function createTaperedTube(curve, radius, tip, segments = 24, radial = 8) {
    const tube = new TubeGeometry(curve, segments, radius, radial, false);
    const position = tube.attributes.position;
    const vertex = new Vector3();
    const axis = new Vector3();
    for (let ring = 0; ring <= segments; ring++) {
        curve.getPointAt(ring / segments, axis);
        const taper = 1 - (1 - tip) * ring / segments;
        for (let side = 0; side <= radial; side++) {
            const index = ring * (radial + 1) + side;
            vertex.fromBufferAttribute(position, index).sub(axis).multiplyScalar(taper).add(axis);
            position.setXYZ(index, vertex.x, vertex.y, vertex.z);
        }
    }
    tube.computeVertexNormals();
    return tube;
}

// A pine leans out with a tapered, bent trunk and carries flat tiers of
// needle clouds on short branches, the way pines are drawn in shan shui.
function createPine(random, height, lean) {
    const pine = new Group();
    const points = [];
    for (let step = 0; step <= 5; step++) {
        const t = step / 5;
        points.push(new Vector3(
            lean * height * t * t + (random() - 0.5) * 0.25 * height * t,
            height * t,
            (random() - 0.5) * 0.15 * height * t,
        ));
    }
    const curve = new CatmullRomCurve3(points);
    pine.add(new Mesh(createTaperedTube(curve, height * 0.045, 0.35), materials.trunk));

    const pad = createTuftGeometry(height);
    const branch = new CylinderGeometry(0.5, 1, 1, 6);
    const up = new Vector3(0, 1, 0);
    const tiers = 5;
    for (let tier = 0; tier < tiers; tier++) {
        const t = 0.45 + 0.55 * tier / (tiers - 1);
        const base = curve.getPointAt(Math.min(t, 0.98));
        const side = tier % 2 ? 1 : -1;
        const width = height * (0.38 - 0.22 * tier / (tiers - 1)) * (0.85 + 0.3 * random());
        const reach = new Vector3(side * width * 0.7 + lean * width * 0.5, width * 0.12, (random() - 0.5) * width * 0.5);
        // Each tier is a loose clump of needle tufts rather than one disc.
        for (let tuft = 0; tuft < 4; tuft++) {
            const cloud = new Mesh(pad, materials.needles);
            const spread = (tuft - 1.5) / 1.5;
            cloud.position.copy(base).add(reach).add(new Vector3(
                spread * width * 0.45,
                (random() - 0.3) * width * 0.12,
                (random() - 0.5) * width * 0.5,
            ));
            const scale = width * (0.42 + 0.18 * random()) * (1 - 0.35 * Math.abs(spread));
            cloud.scale.set(scale, scale * 0.5, scale * 0.8);
            cloud.rotation.set((random() - 0.5) * 0.3, random() * Math.PI, (random() - 0.5) * 0.3);
            pine.add(cloud);
        }
        const limb = new Mesh(branch, materials.trunk);
        limb.position.copy(base).addScaledVector(reach, 0.5);
        limb.quaternion.copy(new Quaternion().setFromUnitVectors(up, reach.clone().normalize()));
        limb.scale.set(height * 0.018, reach.length(), height * 0.018);
        pine.add(limb);
    }
    return pine;
}

// A small autumn shrub: twigs fanning out of the stone carry clusters of red
// leaves, the spot of colour an ink painting is built around.
function createShrub(random) {
    const shrub = new Group();
    const twig = new CylinderGeometry(0.02, 0.045, 1, 5);
    const leaves = createTuftGeometry(5.7);
    const up = new Vector3(0, 1, 0);
    for (let index = 0; index < 5; index++) {
        const angle = index * 2.4 + random() * 0.6;
        const length = 0.7 + 0.6 * random();
        const spread = 0.6 + 0.6 * random();
        const tip = new Vector3(Math.cos(angle) * spread, 1, Math.sin(angle) * spread).normalize().multiplyScalar(length);
        const stem = new Mesh(twig, materials.trunk);
        stem.position.copy(tip).multiplyScalar(0.5);
        stem.quaternion.setFromUnitVectors(up, tip.clone().normalize());
        stem.scale.set(1, length, 1);
        shrub.add(stem);
        for (const along of [0.6, 1]) {
            const tuft = new Mesh(leaves, materials.accent);
            const scale = (0.2 + 0.12 * random()) * (0.7 + 0.3 * along);
            tuft.position.copy(tip).multiplyScalar(along).add(new Vector3(random() - 0.5, random() - 0.3, random() - 0.5).multiplyScalar(0.25));
            tuft.scale.set(scale, scale * 0.8, scale);
            tuft.rotation.set(random(), random() * Math.PI, random());
            shrub.add(tuft);
        }
    }
    return shrub;
}

// A sampan with a fisherman in a red coat under a conical hat, facing the
// open water.
function createBoat() {
    const boat = new Group();
    const hull = new Mesh(new SphereGeometry(1, 32, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), materials.boat);
    hull.scale.set(1.9, 0.38, 0.5);
    hull.position.y = 0.22;
    const body = new Mesh(new ConeGeometry(0.26, 0.75, 12), materials.accent);
    body.position.set(0.35, 0.55, 0);
    const hat = new Mesh(new ConeGeometry(0.42, 0.2, 16), materials.boat);
    hat.position.set(0.35, 0.98, 0);
    const rod = new Mesh(new CylinderGeometry(0.012, 0.02, 3.4, 5), materials.boat);
    rod.position.set(-0.75, 1.35, 0.15);
    rod.rotation.z = 1.05;
    boat.add(hull, body, hat, rod);
    return boat;
}

// The low far range shared by every scene as a backdrop.
function createFarRange() {
    const range = new Group();
    const farRange = [
        [-130, -150, 26, 22], [-85, -165, 30, 30], [-40, -140, 22, 20], [5, -175, 34, 34],
        [55, -150, 24, 24], [100, -165, 30, 27], [145, -145, 22, 19],
    ];
    farRange.forEach(([x, z, radius, height], index) => {
        range.add(createPeak({ x, z, radius, height, seed: 40 + index * 3.7, ridges: 5, roughness: 0.25 }, materials.far));
    });
    return range;
}

function createWorld(group) {
    return { group, mixers: [], movers: [], elapsed: 0 };
}

// Scales a model so its largest side measures size, centred on the origin
// and standing on the ground plane.
function fitModel(object, size) {
    const box = new Box3().setFromObject(object);
    const extent = box.getSize(new Vector3());
    object.scale.multiplyScalar(size / Math.max(extent.x, extent.y, extent.z));
    object.updateMatrixWorld(true);
    box.setFromObject(object);
    const center = box.getCenter(new Vector3());
    object.position.x -= center.x;
    object.position.z -= center.z;
    object.position.y -= box.min.y;
}

// Replaces glTF materials with ink surface materials that keep their colour,
// texture and cut-out alpha. Blended glass is cut away so it does not hide
// what lies behind it as solid ink.
function inkModel(root, style) {
    const converted = new Map();
    const sources = new Set();
    root.traverse((mesh) => {
        if (!mesh.isMesh) {
            return;
        }
        const source = mesh.material;
        const vertexColors = Boolean(mesh.geometry.attributes.color);
        const flatShading = !mesh.geometry.attributes.normal;
        const key = `${source.uuid}:${vertexColors}:${flatShading}`;
        if (!converted.has(key)) {
            converted.set(key, inkWash.createMaterial({
                ...style,
                color: source.color,
                map: source.map,
                opacity: source.opacity,
                alphaCutoff: source.transparent ? 0.75 : source.alphaTest,
                vertexColors,
                flatShading,
                doubleSided: source.side === DoubleSide,
            }));
        }
        mesh.material = converted.get(key);
        sources.add(source);
    });
    sources.forEach((material) => material.dispose());
}

async function loadTokyo() {
    const gltf = await gltfLoader.loadAsync(`${MODEL_PATH}LittlestTokyo.glb`);
    inkModel(gltf.scene, {
        tone: 0.75, contrast: 0.7, cun: 0.15, cunScale: [2, 2, 2], albedoInk: 0.55, wet: 0.5, pigment: InkPigment.ROCK,
    });
    fitModel(gltf.scene, 40);
    const world = createWorld(new Group().add(gltf.scene, createFarRange()));
    const mixer = new AnimationMixer(gltf.scene);
    mixer.clipAction(gltf.animations[0]).play();
    world.mixers.push(mixer);
    return world;
}

// Cranes circle above the peaks of the procedural scene. They are optional:
// if the model cannot be loaded the landscape stays as it is.
async function addCranes(world) {
    const gltf = await gltfLoader.loadAsync(`${MODEL_PATH}Stork.glb`);
    const [clip] = gltf.animations;
    const stork = gltf.scene.children[0];
    inkModel(stork, {
        tone: 0.8, contrast: 0.6, cun: 0, albedoInk: 0.8, line: 0.8, wet: 0.4, pigment: InkPigment.ACCENT,
    });
    fitModel(stork, 3);
    for (let index = 0; index < 4; index++) {
        const crane = stork.clone();
        const mixer = new AnimationMixer(crane);
        mixer.clipAction(clip).play().time = index * 0.27 * clip.duration;
        world.mixers.push(mixer);
        world.movers.push((elapsed) => {
            const angle = elapsed * 0.12 + index * 0.45;
            const radius = 16 + index * 2.5;
            crane.position.set(Math.cos(angle) * radius + 4, 24 + index * 1.4 + Math.sin(elapsed * 0.7 + index) * 0.6, Math.sin(angle) * radius * 0.5 - 18);
            crane.rotation.y = -angle;
        });
        world.group.add(crane);
    }
    if (activeWorld === world) {
        invalidateSurface();
    }
}

// Switches to a scene, loading it on first use. A stale request is dropped
// when a newer one supersedes it, but its scene stays cached. A failed load
// falls back to the procedural scene and can be retried later.
async function showScene(key) {
    const request = ++sceneRequest;
    const { label, load } = scenePresets[key];
    if (!worlds.has(key)) {
        worlds.set(key, load());
    }
    sceneStatus = `${label} · loading…`;
    requestRender();
    try {
        await worlds.get(key);
    } catch (error) {
        console.error(`Failed to load the ${label} scene`, error);
        worlds.delete(key);
        if (request === sceneRequest) {
            // Refreshing the pane fires the scene binding, which shows the
            // fallback scene.
            params.scene = FALLBACK_SCENE;
            pane.refresh();
            sceneNotice = `${label} failed to load`;
        }
        return;
    }
    if (request === sceneRequest) {
        activateWorld(key);
    }
}

async function activateWorld(key) {
    const world = await worlds.get(key);
    const preset = scenePresets[key];
    if (activeWorld) {
        scene.remove(activeWorld.group);
    }
    activeWorld = world;
    scene.add(world.group);
    sceneStatus = preset.label;
    if (key !== FALLBACK_SCENE) {
        sceneNotice = '';
    }
    Object.assign(params, preset.settings);
    pane.refresh();
    controls.minDistance = preset.distance[0];
    controls.maxDistance = preset.distance[1];
    [controls.minAzimuthAngle, controls.maxAzimuthAngle] = preset.azimuth;
    controls.maxPolarAngle = preset.maxPolar;
    controls.target.set(...preset.target);
    camera.position.set(...preset.camera);
    controls.update();
    invalidateSurface();
}

// Composition after the "three distances": a near rock with pines, a tall
// central peak cluster across the water, and a low range fading far behind.
function buildLandscape() {
    const random = mulberry32(20261204);
    const landscape = new Group().add(createFarRange());
    const midRange = [
        { x: 6, z: -58, radius: 15, height: 46, lean: -0.05, ridges: 9 },
        { x: -15, z: -50, radius: 11, height: 33, lean: 0.06 },
        { x: 25, z: -66, radius: 12, height: 36, lean: -0.08 },
        { x: -34, z: -72, radius: 15, height: 28 },
        { x: 42, z: -48, radius: 9, height: 20, lean: 0.1 },
        { x: -4, z: -40, radius: 7, height: 14, ridges: 5 },
    ];
    midRange.forEach((peak, index) => landscape.add(createPeak({ ...peak, seed: 7 + index * 5.3 }, materials.peak)));

    const rock = createPeak({ x: -17, z: 3, radius: 6.5, height: 9, seed: 3.1, ridges: 6, roughness: 0.45 }, materials.rock);
    const stone = createPeak({ x: -9, z: 9, radius: 2.4, height: 2.2, seed: 11.4, ridges: 4, roughness: 0.5 }, materials.rock);
    landscape.add(rock, stone);
    rock.updateMatrixWorld();
    const raycaster = new Raycaster();
    const down = new Vector3(0, -1, 0);
    for (const [x, z, height, lean] of [[-17.5, 2.5, 7.5, 0.25], [-14.5, 4.5, 6, 0.9], [-19.5, 0.5, 5, -0.3]]) {
        raycaster.set(new Vector3(x, 50, z), down);
        const [hit] = raycaster.intersectObject(rock);
        const pine = createPine(random, height, lean);
        pine.position.set(x, (hit?.point.y ?? 0) - 0.3, z);
        landscape.add(pine);
    }

    stone.updateMatrixWorld();
    raycaster.set(new Vector3(-8.6, 50, 9.2), down);
    const [stoneTop] = raycaster.intersectObject(stone);
    const shrub = createShrub(random);
    shrub.position.set(-8.6, (stoneTop?.point.y ?? 0) - 0.1, 9.2);
    shrub.scale.setScalar(1.5);
    landscape.add(shrub);

    const boat = createBoat();
    boat.position.set(5, 0, 9);
    boat.rotation.y = 0.25;
    const water = new Mesh(new PlaneGeometry(1200, 1200), materials.water);
    water.rotation.x = -Math.PI / 2;
    landscape.add(boat, water);
    const world = createWorld(landscape);
    addCranes(world).catch((error) => console.warn('Cranes are unavailable', error));
    return world;
}

function describeStats() {
    let meshCount = 0;
    let triangleCount = 0;
    activeWorld.group.traverse((mesh) => {
        if (mesh.isMesh) {
            const { index, attributes } = mesh.geometry;
            triangleCount += (index ? index.count : attributes.position.count) / 3;
            meshCount++;
        }
    });
    return [
        `Ink wash · ${viewNames[params.view]}`,
        `scene      ${sceneStatus}${sceneNotice && ` · ${sceneNotice}, procedural fallback`}`,
        `buffer     ${drawingSize.x}×${drawingSize.y} · dpr ${renderer.getPixelRatio()}`,
        `meshes     ${meshCount} · triangles ${triangleCount.toLocaleString('en-US')}`,
        `surface    ${captures.toLocaleString('en-US')} captures · 3 targets + depth`,
        `palette    ${paletteNames[params.palette]} · scene colour ${params.sceneColor}`,
        `ink        ${params.levels} shades · line ${params.lineWidth}px · bleed ${params.bleed}px`,
        `mist       top ${params.mistTop} · ${params.drift ? 'drifting' : 'still'}`,
    ];
}

function updateStats() {
    if (!activeWorld) {
        return;
    }
    const [title, ...body] = describeStats();
    statsTitle.textContent = `${statsCollapsed ? '▸' : '▾'} ${title}`;
    if (!statsCollapsed) {
        statsBody.textContent = body.join('\n');
    }
}

function toggleStatsPanel() {
    statsCollapsed = !statsCollapsed;
    statsBody.hidden = statsCollapsed;
    updateStats();
}

function resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.getDrawingBufferSize(drawingSize);
    inkWash.setSize(drawingSize.x, drawingSize.y, renderer.getPixelRatio());
    camera.aspect = width / height;
    camera.zoom = Math.min(camera.aspect, 1);
    camera.updateProjectionMatrix();
    invalidateSurface();
}

function invalidateSurface() {
    dirty = true;
    requestRender();
}

function requestRender() {
    if (!frame && !disposed) {
        frame = requestAnimationFrame(render);
    }
}

// The surface buffers are captured only when the view, a surface setting or
// an animated scene changes. Drifting mist keeps the loop running for the
// two screen passes.
function render(time) {
    frame = 0;
    controls.update();
    const delta = Math.min((time - lastTime) / 1000, MAX_FRAME_SECONDS);
    lastTime = time;
    if (params.drift) {
        mistTime += delta * params.driftSpeed;
    }
    const animating = params.animate && activeWorld.mixers.length + activeWorld.movers.length > 0;
    if (animating) {
        activeWorld.elapsed += delta;
        activeWorld.mixers.forEach((mixer) => mixer.update(delta));
        activeWorld.movers.forEach((move) => move(activeWorld.elapsed));
        dirty = true;
    }
    if (dirty) {
        const azimuth = MathUtils.degToRad(params.azimuth);
        const elevation = MathUtils.degToRad(params.elevation);
        lightDirection.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
        inkWash.capture(renderer, scene, camera, {
            lightDirection, levels: params.levels, density: params.density, palette: params.palette, sceneColor: params.sceneColor,
        });
        captures++;
        dirty = false;
    }
    inkWash.render(renderer, params, mistTime);
    updateStats();
    if (params.drift || animating) {
        requestRender();
    }
}

async function dispose(event) {
    if (event.persisted) {
        return;
    }
    disposed = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    controls.dispose();
    pane.dispose();
    dracoLoader.dispose();
    const resources = new Set();
    const loaded = await Promise.allSettled(worlds.values());
    loaded.filter(({ status }) => status === 'fulfilled').forEach(({ value }) => value.group.traverse((mesh) => {
        if (mesh.isMesh) {
            resources.add(mesh.geometry);
            const map = mesh.material.uniforms.albedoMap.value;
            if (map) {
                resources.add(map);
            }
        }
    }));
    resources.forEach((resource) => resource.dispose());
    inkWash.dispose();
    renderer.dispose();
}
