import {
    CylinderGeometry,
    DataTexture,
    FloatType,
    Group,
    Mesh,
    MeshStandardMaterial,
    Object3D,
    PerspectiveCamera,
    PointLight,
    Quaternion,
    RGBAFormat,
    Scene,
    Vector2,
    Vector3,
    WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { Pane } from 'tweakpane';
import { SceneCompiler } from '../extend/path-tracing/compiler/SceneCompiler.js';
import { PathTracer } from '../extend/path-tracing/PathTracer.js';
import {
    ClayOperation,
    ClayShapeType,
    computeClayBounds,
    createClayGlsl,
    createClayUniforms,
    marchClay,
    MAX_CLAY_SHAPES,
    pickShape,
    writeClayShapes,
} from '../extend/sdf/ClayShapes.js';
import { getAssetURL } from '/extend/tools/Tool.js';

/**
 * A small clay editor on the path tracer's optional SDF surface. The
 * sculpture is a list of primitives that smoothly add to or carve from the
 * clay; it is traced as one signed distance field next to the triangle floor,
 * so it reflects, shadows, and bleeds color like any other surface.
 *
 * Tick New shape › Place on tap, then tap with Add or Carve to place a shape
 * on the clay or the floor; tap with Select, or with placing off, to pick
 * one, then drag the gizmo or edit it in the panel. While an
 * edit or a camera move is under way, a shaded preview stands in; full path
 * tracing resumes shortly after.
 *
 * Smooth union and subtraction and the ellipsoid bound follow Inigo Quilez:
 * https://iquilezles.org/articles/smin/ and
 * https://iquilezles.org/articles/distfunctions/
 */

const RESUME_DELAY_MS = 300;
// Auto tiles split a sample over frames so one frame of path tracing stays
// near this GPU time and orbiting, the gizmo, and the panel stay smooth.
const FRAME_BUDGET_MS = 20;
const MAX_AUTO_TILES = 6;
const TAP_SLOP = 6;
const FLOOR_RADIUS = 4;
const MIN_SIZE = 0.01;
const MAX_SIZE = 2;
const UNDO_LIMIT = 100;
// PathTracer debug mode 10 shades base color by the facing ratio.
const FACING_DEBUG_MODE = 10;
const UP = new Vector3(0, 1, 0);
// The point light hangs over the middle of the floor and aims its
// brightness at the sculpture's usual height.
const LIGHT_TARGET = new Vector3(0, 0.5, 0);

const typeOptions = {
    Sphere: ClayShapeType.SPHERE,
    Box: ClayShapeType.BOX,
    Capsule: ClayShapeType.CAPSULE,
    Torus: ClayShapeType.TORUS,
};
const typeNames = Object.fromEntries(Object.entries(typeOptions).map(([name, type]) => [type, name.toLowerCase()]));
const operationOptions = { Add: ClayOperation.ADD, Carve: ClayOperation.CARVE };
const toolHints = {
    add: 'Add · tap the clay or floor',
    carve: 'Carve · tap the clay',
    select: 'Select · tap a shape',
};

const params = {
    tool: 'add',
    gizmo: 'translate',
    preview: 'shaded',
    bounces: 4,
    renderScale: 0.75,
    tiles: 0,
    exposure: 1,
};
const lightParams = {
    enabled: true,
    brightness: 3,
    color: '#fff4e0',
    height: 2.5,
};
// Add and Carve place shapes only while `enabled` is ticked; otherwise a
// tap selects, so stray taps never change the clay.
const newShape = { enabled: false, type: ClayShapeType.SPHERE, color: '#e9875a', size: 0.12, blend: 0.08 };
const selectedParams = { type: 0, operation: 0, color: '#ffffff', sizeX: 0, sizeY: 0, sizeZ: 0, blend: 0 };
const clayMaterial = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0 });

// Quaternion [x, y, z, w] turning angle radians about axis 0, 1, or 2.
const axisRotation = (axis, angle) => {
    const rotation = [0, 0, 0, Math.cos(angle / 2)];
    rotation[axis] = Math.sin(angle / 2);
    return rotation;
};

// A chick: body, head, wings, beak, eyes, feet, and a tuft.
function createChick() {
    const yellow = '#f6c945';
    const wing = '#e8ad2e';
    const orange = '#ef7f22';
    const eye = '#1b1b1f';
    const shape = (type, position, size, color, blend, rotation = [0, 0, 0, 1]) => (
        { type, operation: ClayOperation.ADD, position, rotation, size, blend, color }
    );
    const { SPHERE, CAPSULE } = ClayShapeType;
    return [
        shape(SPHERE, [0, 0.42, 0], [0.42, 0.38, 0.4], yellow, 0.1),
        shape(SPHERE, [0, 0.9, 0.1], [0.26, 0.25, 0.26], yellow, 0.14),
        shape(SPHERE, [0.4, 0.46, -0.02], [0.08, 0.2, 0.26], wing, 0.06, axisRotation(2, -0.35)),
        shape(SPHERE, [-0.4, 0.46, -0.02], [0.08, 0.2, 0.26], wing, 0.06, axisRotation(2, 0.35)),
        shape(CAPSULE, [0, 0.86, 0.37], [0.055, 0.05, 0], orange, 0.03, axisRotation(0, Math.PI / 2)),
        shape(SPHERE, [0.1, 0.97, 0.31], [0.035, 0.035, 0.035], eye, 0.01),
        shape(SPHERE, [-0.1, 0.97, 0.31], [0.035, 0.035, 0.035], eye, 0.01),
        shape(SPHERE, [0.14, 0.04, 0.16], [0.09, 0.04, 0.13], orange, 0.04),
        shape(SPHERE, [-0.14, 0.04, 0.16], [0.09, 0.04, 0.13], orange, 0.04),
        shape(CAPSULE, [0, 1.17, 0.06], [0.025, 0.06, 0], yellow, 0.05, axisRotation(0, -0.4)),
    ];
}

const statsTitle = document.querySelector('#stats-title');
const statsBody = document.querySelector('#stats-body');

// Laptops with two GPUs otherwise often run the page on the integrated one.
const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
// The gizmo draws over the traced image, so nothing may clear in between.
renderer.autoClear = false;
document.body.appendChild(renderer.domElement);

const camera = new PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.05, 50);
camera.position.set(0, 1.1, 2.6);
const gizmoScene = new Scene();
const proxy = new Object3D();
gizmoScene.add(proxy);

const pathTracer = new PathTracer(renderer, gizmoScene, camera);
const clayUniforms = createClayUniforms();
pathTracer.setSdf({ glsl: createClayGlsl(), uniforms: clayUniforms });
pathTracer.setSdfMaterial(clayMaterial);
pathTracer.setBounce(params.bounces);
pathTracer.setTiles(1);
pathTracer.setOutputExposure(params.exposure);
pathTracer.setHdrTexture(createGreySky());

const floor = new Mesh(
    new CylinderGeometry(FLOOR_RADIUS, FLOOR_RADIUS, 0.1, 96),
    new MeshStandardMaterial({ color: 0xa0a0a0, metalness: 1, roughness: 0.25 })
);
floor.position.y = -0.05;
const pointLight = new PointLight();
const stage = new Group().add(floor, pointLight);
placePointLight();
stage.updateMatrixWorld(true);
const compiledScene = new SceneCompiler().compile(stage);
pathTracer.setScene(compiledScene);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enablePan = false;
controls.target.set(0, 0.45, 0);
controls.minDistance = 0.6;
controls.maxDistance = 8;
controls.maxPolarAngle = Math.PI * 0.49;
controls.update();

// Registered before this page's pointer listeners, so its axis is already
// resolved when onPointerDown decides whether a press grabs the gizmo.
const transformControls = new TransformControls(camera, renderer.domElement);
transformControls.setSpace('local');
transformControls.setSize(0.8);
gizmoScene.add(transformControls.getHelper());

let shapes = createChick();
let selectedIndex = -1;
let baseSize = [1, 1, 1];
let undoStack = [];
let selectedChangeOpen = false;
// Pane.refresh() emits change events; they must not count as edits.
let syncingPane = false;
let lastEditTime = -Infinity;
let gizmoDragging = false;
let orbiting = false;
let previewActive = false;
let statsCollapsed = false;
let disposed = false;
let environment = null;
let skyNotice = 'loading daytime HDR · grey sky';
let pickNotice = describeTool();
let bounds = { center: [0, 0, 0], radius: 0 };
const tap = { id: -1, x: 0, y: 0 };
const boundsCenter = new Vector3();
const ndc = new Vector2();
const rayOrigin = new Vector3();
const rayDirection = new Vector3();
const quaternion = new Quaternion();
// Frame intervals since the grid last changed, judged by their median so a
// single stall (a shader compile, a hidden tab) does not count as load.
const autoTiles = { intervals: [], lastFrame: 0, changedAt: 0, holdUntil: 0 };
const AUTO_TILE_WINDOW = 15;

const { pane, selectedFolder, sizeZBinding } = initPane();
initEvents();
loadEnvironment();
commitShapes();
applySize();
animate();

function createGreySky() {
    const texture = new DataTexture(new Float32Array([0.6, 0.6, 0.6, 1]), 1, 1, RGBAFormat, FloatType);
    texture.needsUpdate = true;
    return texture;
}

// Intensity scales with the squared distance to LIGHT_TARGET, so
// `brightness` is the illuminance there whatever the height.
function placePointLight() {
    pointLight.position.set(LIGHT_TARGET.x, lightParams.height, LIGHT_TARGET.z);
    pointLight.color.set(lightParams.color);
    pointLight.intensity = lightParams.brightness * pointLight.position.distanceToSquared(LIGHT_TARGET);
}

// The light is always compiled; switching it off only stops the tracer
// from sampling it, and every other setting is rewritten in place.
function updatePointLight() {
    placePointLight();
    pathTracer.setLightsEnabled(lightParams.enabled);
    compiledScene.updateLights();
    pathTracer.reset();
}

function loadEnvironment() {
    new HDRLoader().loadAsync(`${getAssetURL()}hdrs/daytime.hdr`)
        .then((texture) => {
            if (disposed) {
                texture.dispose();
                return;
            }
            environment = texture;
            pathTracer.setHdrTexture(texture);
            pathTracer.reset();
            skyNotice = 'daytime HDR';
        })
        .catch((error) => {
            console.warn('[Clay] Could not load the HDR; keeping the grey sky.', error);
            skyNotice = 'HDR failed to load · grey sky';
        });
}

function markEdit() {
    lastEditTime = performance.now();
    pathTracer.reset();
}

// Every change to the shape list goes through here: the uniforms, the
// march bound, and the accumulation follow the list.
function commitShapes() {
    writeClayShapes(shapes, clayUniforms);
    bounds = computeClayBounds(shapes);
    pathTracer.setSdfBounds(boundsCenter.fromArray(bounds.center), bounds.radius);
    markEdit();
}

function pushUndo() {
    undoStack.push({ shapes: structuredClone(shapes), selectedIndex });
    undoStack = undoStack.slice(-UNDO_LIMIT);
}

function undo() {
    const state = undoStack.pop();
    if (!state) {
        pickNotice = 'nothing to undo';
        return;
    }
    shapes = state.shapes;
    commitShapes();
    select(state.selectedIndex);
    pickNotice = 'undone';
}

function replaceShapes(nextShapes, notice) {
    pushUndo();
    shapes = nextShapes;
    commitShapes();
    select(-1);
    pickNotice = notice;
}

function select(index) {
    selectedIndex = index;
    selectedFolder.hidden = index < 0;
    if (index < 0) {
        transformControls.detach();
        return;
    }
    syncProxy();
    transformControls.attach(proxy);
    syncSelectedPane();
}

function syncProxy() {
    const shape = shapes[selectedIndex];
    proxy.position.fromArray(shape.position);
    proxy.quaternion.fromArray(shape.rotation);
    proxy.scale.set(1, 1, 1);
    proxy.updateMatrixWorld();
    baseSize = [...shape.size];
}

function syncSelectedPane() {
    const shape = shapes[selectedIndex];
    Object.assign(selectedParams, {
        type: shape.type,
        operation: shape.operation,
        color: shape.color,
        sizeX: shape.size[0],
        sizeY: shape.size[1],
        sizeZ: shape.size[2],
        blend: shape.blend,
    });
    sizeZBinding.hidden = shape.type === ClayShapeType.CAPSULE || shape.type === ClayShapeType.TORUS;
    syncingPane = true;
    pane.refresh();
    syncingPane = false;
}

function deleteSelected() {
    if (selectedIndex < 0) {
        return;
    }
    pushUndo();
    shapes.splice(selectedIndex, 1);
    commitShapes();
    select(-1);
    pickNotice = 'deleted';
}

function duplicateSelected() {
    if (shapes.length >= MAX_CLAY_SHAPES) {
        pickNotice = `limit of ${MAX_CLAY_SHAPES} shapes reached`;
        return;
    }
    pushUndo();
    const copy = structuredClone(shapes[selectedIndex]);
    copy.position[0] += 0.15;
    shapes.push(copy);
    commitShapes();
    select(shapes.length - 1);
    pickNotice = `duplicated as #${selectedIndex}`;
}

function setGizmoMode(mode) {
    params.gizmo = mode;
    transformControls.setMode(mode);
    syncingPane = true;
    pane.refresh();
    syncingPane = false;
}

// Sizes by type for the "New shape" size: radii for a sphere, half extents
// for a box, radius and half length for a capsule, ring radii for a torus.
function newShapeSize(type, size) {
    switch (type) {
        case ClayShapeType.BOX:
            return [size * 0.8, size * 0.8, size * 0.8];
        case ClayShapeType.CAPSULE:
            return [size * 0.5, size, 0];
        case ClayShapeType.TORUS:
            return [size, size * 0.35, 0];
        default:
            return [size, size, size];
    }
}

// The camera ray through a canvas point against the clay and the floor
// disc. Returns the nearest hit with its outward normal, or null.
function castRay(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    rayOrigin.copy(camera.position);
    rayDirection.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(rayOrigin).normalize();
    const origin = rayOrigin.toArray();
    const direction = rayDirection.toArray();

    let floorDistance = Infinity;
    if (direction[1] < 0) {
        const t = -origin[1] / direction[1];
        if (Math.hypot(origin[0] + direction[0] * t, origin[2] + direction[2] * t) <= FLOOR_RADIUS) {
            floorDistance = t;
        }
    }
    const clayHit = marchClay(shapes, origin, direction, { maxDistance: Math.min(floorDistance, camera.far), tolerance: 1e-3 });
    if (clayHit) {
        return { onClay: true, point: clayHit.point, normal: clayHit.normal };
    }
    if (floorDistance < Infinity) {
        return { onClay: false, point: origin.map((value, axis) => value + direction[axis] * floorDistance), normal: [0, 1, 0] };
    }
    return null;
}

// Add sinks half of the new shape into the surface; Carve centers the
// cutter on it. Both lay the shape's local Y along the surface normal.
function placeShape(hit, operation) {
    if (shapes.length >= MAX_CLAY_SHAPES) {
        pickNotice = `limit of ${MAX_CLAY_SHAPES} shapes reached`;
        return;
    }
    const normal = new Vector3().fromArray(hit.normal);
    const offset = operation === ClayOperation.ADD ? newShape.size * 0.5 : 0;
    pushUndo();
    shapes.push({
        type: newShape.type,
        operation,
        position: hit.point.map((value, axis) => value + hit.normal[axis] * offset),
        rotation: quaternion.setFromUnitVectors(UP, normal).toArray(),
        size: newShapeSize(newShape.type, newShape.size),
        blend: newShape.blend,
        color: newShape.color,
    });
    commitShapes();
    select(shapes.length - 1);
    pickNotice = `${operation === ClayOperation.ADD ? 'added' : 'carved'} ${typeNames[newShape.type]} #${selectedIndex} on the ${hit.onClay ? 'clay' : 'floor'}`;
}

function applyTool(clientX, clientY) {
    const hit = castRay(clientX, clientY);
    if (params.tool === 'select' || !newShape.enabled) {
        if (hit?.onClay) {
            select(pickShape(shapes, hit.point));
            pickNotice = `selected #${selectedIndex}`;
        } else {
            select(-1);
            pickNotice = 'deselected';
        }
        if (params.tool !== 'select') {
            pickNotice += ' · tick New shape › Place on tap to add';
        }
        return;
    }
    if (!hit) {
        pickNotice = 'missed · tap the clay or the floor';
        return;
    }
    placeShape(hit, params.tool === 'carve' ? ClayOperation.CARVE : ClayOperation.ADD);
}

function describeTool() {
    if (params.tool === 'select' || newShape.enabled) {
        return toolHints[params.tool];
    }
    return `${params.tool === 'add' ? 'Add' : 'Carve'} is off · tick New shape › Place on tap`;
}

function onPointerDown(event) {
    if (!event.isPrimary || transformControls.axis !== null) {
        cancelTap();
        return;
    }
    tap.id = event.pointerId;
    tap.x = event.clientX;
    tap.y = event.clientY;
}

function onPointerUp(event) {
    if (event.pointerId !== tap.id) {
        return;
    }
    cancelTap();
    if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= TAP_SLOP) {
        applyTool(event.clientX, event.clientY);
    }
}

function cancelTap() {
    tap.id = -1;
}

// Scaling maps the proxy's local scale onto the size the drag started from,
// so the gizmo stays at scale 1 between drags. The uniform handle divides by
// the grab point's offset from the center, so a grab near the center can
// return any factor; the clamp keeps the shape and its bound usable.
function onGizmoChange() {
    const shape = shapes[selectedIndex];
    shape.position = proxy.position.toArray();
    shape.rotation = proxy.quaternion.toArray();
    if (transformControls.mode === 'scale') {
        shape.size = baseSize.map((value, axis) => (
            value > 0 ? Math.min(Math.max(value * Math.abs(proxy.scale.getComponent(axis)), MIN_SIZE), MAX_SIZE) : 0
        ));
    }
    commitShapes();
}

// Wraps a "Selected" panel handler: a slider drag or color pick is one undo
// step, opened by its first change and closed by its last.
function editSelected(apply) {
    return (event) => {
        if (syncingPane) {
            return;
        }
        if (!selectedChangeOpen) {
            pushUndo();
            selectedChangeOpen = true;
        }
        apply(shapes[selectedIndex], event.value);
        selectedChangeOpen = !event.last;
        commitShapes();
    };
}

function initPane() {
    const pane = new Pane({ title: 'SDF clay' });
    statsTitle.addEventListener('click', toggleStatsPanel);
    pane.addButton({ title: 'Collapse / expand stats' }).on('click', toggleStatsPanel);

    pane.addBinding(params, 'tool', {
        label: 'Tool',
        options: { 'Add (tap)': 'add', 'Carve (tap)': 'carve', 'Select (tap)': 'select' },
    }).on('change', () => {
        pickNotice = describeTool();
    });
    pane.addBinding(params, 'gizmo', {
        label: 'Gizmo (W/E/R)',
        options: { Move: 'translate', Rotate: 'rotate', Scale: 'scale' },
    }).on('change', ({ value }) => transformControls.setMode(value));
    pane.addButton({ title: 'Undo (Ctrl+Z)' }).on('click', undo);
    pane.addButton({ title: 'Clear clay' }).on('click', () => replaceShapes([], 'cleared · Undo brings it back'));
    pane.addButton({ title: 'Reset to chick' }).on('click', () => replaceShapes(createChick(), 'reset to the chick'));

    const newFolder = pane.addFolder({ title: 'New shape' });
    newFolder.addBinding(newShape, 'enabled', { label: 'Place on tap' }).on('change', () => {
        pickNotice = describeTool();
    });
    newFolder.addBinding(newShape, 'type', { label: 'Type', options: typeOptions });
    newFolder.addBinding(newShape, 'color', { label: 'Color' });
    newFolder.addBinding(newShape, 'size', { label: 'Size', min: 0.02, max: 0.5, step: 0.005 });
    newFolder.addBinding(newShape, 'blend', { label: 'Blend', min: 0, max: 0.4, step: 0.005 });

    const selectedFolder = pane.addFolder({ title: 'Selected' });
    selectedFolder.hidden = true;
    selectedFolder.addBinding(selectedParams, 'type', { label: 'Type', options: typeOptions })
        .on('change', editSelected((shape, type) => {
            shape.type = type;
            sizeZBinding.hidden = type === ClayShapeType.CAPSULE || type === ClayShapeType.TORUS;
        }));
    selectedFolder.addBinding(selectedParams, 'operation', { label: 'Operation', options: operationOptions })
        .on('change', editSelected((shape, operation) => {
            shape.operation = operation;
        }));
    selectedFolder.addBinding(selectedParams, 'color', { label: 'Color' })
        .on('change', editSelected((shape, color) => {
            shape.color = color;
        }));
    ['sizeX', 'sizeY'].forEach((key, axis) => {
        selectedFolder.addBinding(selectedParams, key, { label: `Size ${'XY'[axis]}`, min: MIN_SIZE, max: MAX_SIZE, step: 0.005 })
            .on('change', editSelected((shape, value) => {
                shape.size[axis] = value;
                baseSize[axis] = value;
            }));
    });
    const sizeZBinding = selectedFolder.addBinding(selectedParams, 'sizeZ', { label: 'Size Z', min: MIN_SIZE, max: MAX_SIZE, step: 0.005 })
        .on('change', editSelected((shape, value) => {
            shape.size[2] = value;
            baseSize[2] = value;
        }));
    selectedFolder.addBinding(selectedParams, 'blend', { label: 'Blend', min: 0, max: 0.4, step: 0.005 })
        .on('change', editSelected((shape, blend) => {
            shape.blend = blend;
        }));
    selectedFolder.addButton({ title: 'Duplicate' }).on('click', duplicateSelected);
    selectedFolder.addButton({ title: 'Delete (Del)' }).on('click', deleteSelected);

    const materialFolder = pane.addFolder({ title: 'Clay material' });
    materialFolder.addBinding(clayMaterial, 'roughness', { label: 'Roughness', min: 0.02, max: 1, step: 0.01 })
        .on('change', applyClayMaterial);
    materialFolder.addBinding(clayMaterial, 'metalness', { label: 'Metalness', min: 0, max: 1, step: 0.01 })
        .on('change', applyClayMaterial);

    const lightFolder = pane.addFolder({ title: 'Point light' });
    lightFolder.addBinding(lightParams, 'enabled', { label: 'On' }).on('change', updatePointLight);
    lightFolder.addBinding(lightParams, 'brightness', { label: 'Brightness', min: 0, max: 20, step: 0.1 })
        .on('change', updatePointLight);
    lightFolder.addBinding(lightParams, 'color', { label: 'Color' }).on('change', updatePointLight);
    lightFolder.addBinding(lightParams, 'height', { label: 'Height', min: 1.5, max: 5, step: 0.05 })
        .on('change', updatePointLight);

    const renderFolder = pane.addFolder({ title: 'Render' });
    renderFolder.addBinding(params, 'preview', {
        label: 'While editing',
        options: { 'Shaded preview': 'shaded', 'Path traced': 'path' },
    }).on('change', markEdit);
    renderFolder.addBinding(params, 'bounces', { label: 'Bounces', min: 1, max: 8, step: 1 }).on('change', ({ value }) => {
        pathTracer.setBounce(value);
        pathTracer.reset();
    });
    renderFolder.addBinding(params, 'renderScale', {
        label: 'Resolution',
        options: { '100%': 1, '75%': 0.75, '50%': 0.5 },
    }).on('change', applySize);
    renderFolder.addBinding(params, 'tiles', {
        label: 'Tiles',
        options: { Auto: 0, '1×1': 1, '2×2': 2, '3×3': 3, '4×4': 4 },
    }).on('change', ({ value }) => setTiles(value === 0 ? 1 : value));
    renderFolder.addBinding(params, 'exposure', { label: 'Exposure', min: 0.1, max: 4, step: 0.05 })
        .on('change', ({ value }) => pathTracer.setOutputExposure(value));

    return { pane, selectedFolder, sizeZBinding };
}

function applyClayMaterial() {
    pathTracer.setSdfMaterial(clayMaterial);
    pathTracer.reset();
}

function initEvents() {
    controls.addEventListener('start', () => {
        orbiting = true;
    });
    controls.addEventListener('change', markEdit);
    controls.addEventListener('end', () => {
        orbiting = false;
        lastEditTime = performance.now();
    });

    transformControls.addEventListener('dragging-changed', ({ value }) => {
        gizmoDragging = value;
        controls.enabled = !value;
        lastEditTime = performance.now();
    });
    transformControls.addEventListener('mouseDown', pushUndo);
    transformControls.addEventListener('objectChange', onGizmoChange);
    transformControls.addEventListener('mouseUp', () => {
        syncProxy();
        syncSelectedPane();
    });

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', cancelTap);

    window.addEventListener('keydown', (event) => {
        if (event.target instanceof HTMLInputElement) {
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
            event.preventDefault();
            undo();
            return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }
        const mode = { w: 'translate', e: 'rotate', r: 'scale' }[event.key.toLowerCase()];
        if (mode) {
            setGizmoMode(mode);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            deleteSelected();
        }
    });
    window.addEventListener('resize', applySize);
    window.addEventListener('pagehide', dispose);
}

// Resolution is relative to CSS pixels, not device pixels: on a high-DPI
// screen the device resolution would multiply the trace cost by DPR²,
// and the soft clay gains little from it.
function applySize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    pathTracer.setSize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio, 1) * params.renderScale);
    pathTracer.reset();
}

function setTiles(tiles) {
    pathTracer.setTiles(tiles);
    autoTiles.intervals = [];
    autoTiles.changedAt = performance.now();
}

// Grows the grid at once when frames run over budget. Under budget the
// frame rate is capped by the display, which hides the headroom, so the
// grid probes one step smaller; a probe that overloads grows back and
// holds the grid for a while.
function updateAutoTiles(now) {
    autoTiles.intervals.push(now - autoTiles.lastFrame);
    autoTiles.lastFrame = now;
    if (autoTiles.intervals.length < AUTO_TILE_WINDOW) {
        return;
    }
    const frameTime = autoTiles.intervals.toSorted((a, b) => a - b)[AUTO_TILE_WINDOW >> 1];
    autoTiles.intervals.shift();
    const tiles = pathTracer.tilesX;
    if (frameTime > FRAME_BUDGET_MS * 1.25 && tiles < MAX_AUTO_TILES) {
        setTiles(Math.min(Math.ceil(tiles * Math.sqrt(frameTime / FRAME_BUDGET_MS)), MAX_AUTO_TILES));
        autoTiles.holdUntil = now + 5000;
    } else if (frameTime <= FRAME_BUDGET_MS && tiles > 1 && now > autoTiles.holdUntil && now - autoTiles.changedAt > 1000) {
        setTiles(tiles - 1);
    }
}

function describeSelected() {
    if (selectedIndex < 0) {
        return 'none';
    }
    const { type, operation, size, blend } = shapes[selectedIndex];
    const operationName = operation === ClayOperation.ADD ? 'add' : 'carve';
    return `#${selectedIndex} ${operationName} ${typeNames[type]} · size ${size.map((value) => value.toFixed(3)).join(' ')} · blend ${blend.toFixed(3)}`;
}

function updateStats() {
    statsTitle.textContent = `${statsCollapsed ? '▸' : '▾'} SDF clay · ${previewActive ? 'shaded preview' : 'path traced'}`;
    if (statsCollapsed) {
        return;
    }
    const { width, height } = pathTracer.traceRenderTarget;
    const carves = shapes.filter(({ operation }) => operation === ClayOperation.CARVE).length;
    statsBody.textContent = [
        `samples    ${pathTracer.samples.toLocaleString('en-US')} · bounces ${params.bounces}`,
        `trace      ${width}×${height} · tiles ${pathTracer.tilesX}×${pathTracer.tilesY}${params.tiles === 0 ? ' auto' : ''}`,
        `shapes     ${shapes.length}/${MAX_CLAY_SHAPES} · ${shapes.length - carves} add · ${carves} carve`,
        `selected   ${describeSelected()}`,
        `bounds     center ${bounds.center.map((value) => value.toFixed(2)).join(' ')} · radius ${bounds.radius.toFixed(2)}`,
        `sky        ${skyNotice}`,
        `tap        ${pickNotice}`,
    ].join('\n');
}

function toggleStatsPanel() {
    statsCollapsed = !statsCollapsed;
    statsBody.hidden = statsCollapsed;
}

// While something moves, the shaded preview traces a whole frame of
// primary rays per update; afterwards one tile of full paths accumulates
// per frame.
function animate(now = performance.now()) {
    if (disposed) {
        return;
    }
    requestAnimationFrame(animate);
    const editing = gizmoDragging || orbiting || now - lastEditTime < RESUME_DELAY_MS;
    const previewing = params.preview === 'shaded' && editing;
    if (previewing !== previewActive) {
        previewActive = previewing;
        pathTracer.setDebugMode(previewing ? FACING_DEBUG_MODE : 0);
        pathTracer.reset();
        autoTiles.lastFrame = now;
    } else if (!previewing && params.tiles === 0) {
        updateAutoTiles(now);
    }
    pathTracer.update(previewing ? pathTracer.tileCount : 1);
    renderer.clearDepth();
    renderer.render(gizmoScene, camera);
    updateStats();
}

function dispose() {
    if (disposed) {
        return;
    }
    disposed = true;
    pane.dispose();
    transformControls.dispose();
    controls.dispose();
    pathTracer.dispose();
    compiledScene.dispose();
    floor.geometry.dispose();
    floor.material.dispose();
    environment?.dispose();
    renderer.dispose();
}
