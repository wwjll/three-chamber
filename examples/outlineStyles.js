import {
    AnimationMixer,
    Box3,
    BoxGeometry,
    Color,
    CylinderGeometry,
    DirectionalLight,
    ExtrudeGeometry,
    Group,
    HemisphereLight,
    LatheGeometry,
    Mesh,
    MeshBasicMaterial,
    MeshStandardMaterial,
    Path,
    PerspectiveCamera,
    PlaneGeometry,
    Scene,
    Shape,
    SphereGeometry,
    TorusGeometry,
    Vector2,
    Vector3,
    WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Pane } from 'tweakpane';
import { OutlineStylesPass } from '../extend/tools/OutlineStylesPass.js';

const KHRONOS_MODEL_PATH = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/';
const THREE_MODEL_PATH = 'https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/models/gltf/';
const LOAD_TIMEOUT_MS = 30000;
const MAX_FRAME_SECONDS = 0.1;
const SCENE_SIZE = 10;
const FALLBACK = 'courtyard';
// Views are fractions of the normalized scene bounds, so they survive
// rescaling. Other scenes orbit the bounds center from direction; fit scales
// the distance by the bounds diagonal.
const scenes = {
    sponza: {
        label: 'Sponza',
        credit: 'Crytek · Khronos',
        url: `${KHRONOS_MODEL_PATH}Sponza/glTF/Sponza.gltf`,
        view: { position: [0.78, 0.2, 0.5], target: [0.25, 0.36, 0.5] },
    },
    michelle: {
        label: 'Michelle (animated)',
        credit: 'Mixamo · three.js',
        url: `${THREE_MODEL_PATH}Michelle.glb`,
        clip: 'SambaDance',
        fit: 0.48,
        direction: [0.35, 0.2, 1],
    },
    courtyard: {
        label: 'Arcade Courtyard',
        credit: 'generated locally',
        view: { position: [0.55, 0.15, 0.95], target: [0.5, 0.4, 0.04] },
    },
};
const styleOptions = {
    Original: 0,
    'Technical Illustration': 1,
    'Clay Model': 2,
    'Patent Line Art': 3,
    'Cartoon Ink': 4,
    'Comic Halftone': 5,
    'Pencil Sketch': 6,
};
const styleNames = Object.fromEntries(Object.entries(styleOptions).map(([name, value]) => [value, name]));
const params = { scene: 'sponza', style: 1, width: 1.5, intensity: 1, playing: true };
const statsTitle = document.querySelector('#stats-title');
const statsBody = document.querySelector('#stats-body');
let statsCollapsed = false;
const camera = new PerspectiveCamera(50, 1, 0.1, 40);
const scene = new Scene();
scene.background = new Color(0xffffff);
const renderer = new WebGLRenderer({ antialias: true });
document.body.appendChild(renderer.domElement);

const outline = new OutlineStylesPass();
const controls = new OrbitControls(camera, renderer.domElement);
controls.enablePan = false;
controls.enableDamping = true;
const keyLight = new DirectionalLight(0xffffff, 2);
keyLight.position.set(-3, 5, 4);
const floor = new Mesh(new PlaneGeometry(200, 200), new MeshBasicMaterial({ color: 0xffffff }));
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.008;
scene.add(keyLight, new HemisphereLight(0xffffff, 0x8793a3, 1.8), floor);

const loader = new GLTFLoader();
const loads = new Map();
const models = new Map([[FALLBACK, prepareModel(createCourtyard())]]);
const animations = new Map();
const drawingSize = new Vector2();
const capture = { count: 0, calls: 0 };
let pane;
let playBinding;
let current;
let state = '';
let selection = 0;
let meshes;
let triangleCount = 0;
let dirty = true;
let frame = 0;
let lastTime = 0;
let disposed = false;

initPane();
controls.addEventListener('change', invalidateGeometry);
window.addEventListener('resize', resize);
window.addEventListener('pagehide', dispose);
resize();
selectScene();

function initPane() {
    pane = new Pane({ title: 'Outline Styles' });
    statsTitle.addEventListener('click', toggleStatsPanel);
    pane.addButton({ title: 'Collapse / expand stats' }).on('click', toggleStatsPanel);
    const sceneFolder = pane.addFolder({ title: 'Scene' });
    sceneFolder.addBinding(params, 'scene', {
        label: 'Scene',
        options: Object.fromEntries(Object.entries(scenes).map(([key, { label }]) => [label, key])),
    }).on('change', selectScene);
    playBinding = sceneFolder.addBinding(params, 'playing', { label: 'Animate', hidden: true }).on('change', requestRender);

    const styleFolder = pane.addFolder({ title: 'Style' });
    styleFolder.addBinding(params, 'style', { label: 'Style', options: styleOptions }).on('change', requestRender);
    styleFolder.addBinding(params, 'width', { label: 'Line width', min: 0.75, max: 4, step: 0.25 }).on('change', requestRender);
    styleFolder.addBinding(params, 'intensity', { label: 'Ink', min: 0, max: 1, step: 0.05 }).on('change', requestRender);
}

function addPart(group, geometry, material, x, y, z) {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
}

// An arched opening from sill to crown, used as a hole in wall shapes.
function archPath(x, sill, spring, radius) {
    return new Path()
        .moveTo(x - radius, sill)
        .lineTo(x + radius, sill)
        .lineTo(x + radius, spring)
        .absarc(x, spring, radius, 0, Math.PI, false)
        .lineTo(x - radius, sill);
}

function wallGeometry(shape, thickness) {
    return new ExtrudeGeometry(shape, {
        depth: thickness,
        bevelSize: 0.03,
        bevelThickness: 0.03,
        bevelSegments: 1,
        curveSegments: 24,
    });
}

// Units are meters. The courtyard runs along z, with the open end at +z
// and the church-like facade at -z.
function createCourtyard() {
    const courtyard = new Group();
    const stone = new MeshStandardMaterial({ color: 0xd9ccb4, roughness: 0.85 });
    const trim = new MeshStandardMaterial({ color: 0xc2b090, roughness: 0.8 });
    const paving = new MeshStandardMaterial({ color: 0xb9ab95, roughness: 0.9 });
    const halfWidth = 4;
    const length = 24;
    const height = 7.5;
    const thickness = 0.8;
    const bay = 3;
    const aisle = 3;

    addPart(courtyard, new BoxGeometry(2 * (halfWidth + thickness + aisle), 0.1, length), paving, 0, 0.05, 0);
    addPart(courtyard, new BoxGeometry(2, 0.06, length - 2), trim, 0, 0.13, 0);

    const arcadeShape = new Shape()
        .moveTo(-length / 2, 0)
        .lineTo(length / 2, 0)
        .lineTo(length / 2, height)
        .lineTo(-length / 2, height)
        .lineTo(-length / 2, 0);
    for (let index = 0; index < length / bay; index++) {
        const x = -length / 2 + bay * (index + 0.5);
        arcadeShape.holes.push(archPath(x, 0.35, 3.2, 1.1), archPath(x, 5.3, 5.9, 0.45));
    }
    const arcade = wallGeometry(arcadeShape, thickness);
    arcade.rotateY(Math.PI / 2);
    const shaft = new CylinderGeometry(0.2, 0.23, 3.4, 24);
    const block = new BoxGeometry(0.7, 0.3, 0.7);
    for (const side of [-1, 1]) {
        const inner = side * halfWidth;
        addPart(courtyard, arcade, stone, side < 0 ? inner - thickness : inner, 0, 0);
        const wallCenter = inner + side * thickness / 2;
        addPart(courtyard, new BoxGeometry(thickness + 0.6, 0.35, length + 0.6), trim, wallCenter, height + 0.17, 0);
        addPart(courtyard, new BoxGeometry(thickness + 0.3, 0.18, length + 0.2), trim, wallCenter, 4.8, 0);
        addPart(courtyard, new BoxGeometry(0.4, height, length), stone, inner + side * (thickness + aisle + 0.2), height / 2, 0);
        addPart(courtyard, new BoxGeometry(aisle + thickness, 0.3, length), trim, inner + side * (thickness + aisle) / 2, height - 0.15, 0);
        for (let index = 1; index < length / bay; index++) {
            const z = -length / 2 + bay * index;
            const x = inner - side * 0.3;
            addPart(courtyard, block, trim, x, 0.15, z);
            addPart(courtyard, shaft, stone, x, 2, z);
            addPart(courtyard, block, trim, x, 3.85, z);
        }
    }

    const facadeWidth = halfWidth + thickness;
    const facadeShape = new Shape()
        .moveTo(-facadeWidth, 0)
        .lineTo(facadeWidth, 0)
        .lineTo(facadeWidth, 9)
        .lineTo(0, 11.5)
        .lineTo(-facadeWidth, 9)
        .lineTo(-facadeWidth, 0);
    facadeShape.holes.push(
        archPath(0, 0.9, 3, 1.2),
        new Path().absarc(0, 6.3, 1.3, 0, 2 * Math.PI, true),
        archPath(-2.8, 1.2, 2.6, 0.6),
        archPath(2.8, 1.2, 2.6, 0.6),
        archPath(-2.8, 4.6, 6.2, 0.45),
        archPath(2.8, 4.6, 6.2, 0.45),
    );
    const facadeZ = -length / 2;
    addPart(courtyard, wallGeometry(facadeShape, 1), stone, 0, 0, facadeZ - 1);
    addPart(courtyard, new TorusGeometry(0.95, 0.07, 8, 48), trim, 0, 6.3, facadeZ - 0.5);
    for (let spoke = 0; spoke < 4; spoke++) {
        const bar = addPart(courtyard, new BoxGeometry(2.5, 0.1, 0.2), trim, 0, 6.3, facadeZ - 0.5);
        bar.rotation.z = spoke * Math.PI / 4;
    }
    addPart(courtyard, new BoxGeometry(2 * facadeWidth + 0.6, 0.3, 1.3), trim, 0, 9.15, facadeZ - 0.5);
    const slope = Math.atan2(2.5, facadeWidth);
    for (const side of [-1, 1]) {
        const rake = addPart(courtyard, new BoxGeometry(Math.hypot(facadeWidth, 2.5) + 0.4, 0.3, 1.3), trim, side * facadeWidth / 2, 10.4, facadeZ - 0.5);
        rake.rotation.z = -side * slope;
    }
    for (let step = 0; step < 3; step++) {
        const depth = 0.6 * (3 - step);
        addPart(courtyard, new BoxGeometry(4.4 - 0.4 * step, 0.3, depth), trim, 0, 0.15 + 0.3 * step, facadeZ + depth / 2);
    }

    const basin = new LatheGeometry([
        new Vector2(0, 0), new Vector2(2, 0), new Vector2(2.05, 0.5), new Vector2(1.85, 0.55), new Vector2(1.8, 0.2), new Vector2(0, 0.2),
    ], 48);
    const bowl = new LatheGeometry([
        new Vector2(0, 1.25), new Vector2(0.7, 1.32), new Vector2(1.05, 1.55), new Vector2(0.95, 1.58), new Vector2(0, 1.45),
    ], 48);
    addPart(courtyard, basin, stone, 0, 0.1, 0);
    addPart(courtyard, new CylinderGeometry(0.18, 0.3, 1.3, 24), trim, 0, 0.75, 0);
    addPart(courtyard, bowl, stone, 0, 0.1, 0);
    addPart(courtyard, new SphereGeometry(0.18, 24, 12), trim, 0, 1.85, 0);

    const urn = new LatheGeometry([
        new Vector2(0, 0), new Vector2(0.3, 0), new Vector2(0.18, 0.2), new Vector2(0.42, 0.6), new Vector2(0.48, 0.9), new Vector2(0.3, 0.95), new Vector2(0, 0.9),
    ], 32);
    for (const x of [-2.4, 2.4]) {
        for (const z of [-6, 6]) {
            addPart(courtyard, block, trim, x, 0.25, z);
            addPart(courtyard, urn, stone, x, 0.4, z);
        }
    }
    return courtyard;
}

// Centers the model on the floor and scales it to a fixed diagonal.
function prepareModel(model) {
    model.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(model);
    const center = bounds.getCenter(new Vector3());
    model.position.sub(new Vector3(center.x, bounds.min.y, center.z));
    const root = new Group().add(model);
    root.scale.setScalar(SCENE_SIZE / bounds.getSize(new Vector3()).length());
    root.updateMatrixWorld(true);
    return root;
}

function frameModel(model, { view, fit, direction = [1.3, 0.9, 2] }) {
    const bounds = new Box3().setFromObject(model);
    const size = bounds.getSize(new Vector3());
    const diagonal = size.length();
    const atFraction = ([x, y, z]) => new Vector3(x, y, z).multiply(size).add(bounds.min);
    let distance;
    if (view) {
        controls.target.copy(atFraction(view.target));
        camera.position.copy(atFraction(view.position));
        distance = camera.position.distanceTo(controls.target);
    } else {
        const center = bounds.getCenter(new Vector3());
        distance = fit * diagonal / Math.tan(camera.fov * Math.PI / 360);
        controls.target.copy(center);
        camera.position.copy(center).addScaledVector(new Vector3(...direction).normalize(), distance);
    }
    camera.near = diagonal / 2000;
    camera.far = diagonal * 4;
    camera.updateProjectionMatrix();
    controls.minDistance = distance * 0.2;
    controls.maxDistance = distance * 1.6;
    controls.maxPolarAngle = view ? Math.PI * 0.62 : Math.PI / 2 - 0.04;
    controls.update();
}

function showModel(key, nextState) {
    state = nextState;
    const model = models.get(key);
    if (model === current) {
        updateStats();
        return;
    }
    current?.removeFromParent();
    current = model;
    scene.add(model);
    frameModel(model, scenes[key]);
    playBinding.hidden = !animations.has(model);

    triangleCount = 0;
    meshes = [{ mesh: floor, original: floor.material, material: outline.partMaterial(0) }];
    model.traverse((mesh) => {
        if (mesh.isMesh) {
            const original = mesh.material;
            const index = mesh.geometry.index;
            triangleCount += (index ? index.count : mesh.geometry.attributes.position.count) / 3;
            meshes.push({ mesh, original, material: outline.partMaterial(meshes.length, [original].flat()[0]) });
        }
    });
    invalidateGeometry();
}

function loadScene(key) {
    if (!loads.has(key)) {
        const load = loader.loadAsync(scenes[key].url).then((gltf) => {
            if (disposed) {
                disposeModel(gltf.scene);
                throw new Error('Page closed while loading');
            }
            const model = prepareModel(gltf.scene);
            const clip = gltf.animations.find(({ name }) => name === scenes[key].clip) ?? gltf.animations[0];
            if (clip) {
                const mixer = new AnimationMixer(gltf.scene);
                mixer.clipAction(clip).play();
                animations.set(model, { mixer, name: clip.name });
            }
            models.set(key, model);
        });
        load.catch(() => loads.delete(key));
        loads.set(key, load);
    }
    return loads.get(key);
}

async function selectScene() {
    const key = params.scene;
    const request = ++selection;
    if (models.has(key)) {
        showModel(key, key === FALLBACK ? 'ready' : 'loaded');
        return;
    }
    showModel(FALLBACK, `loading ${scenes[key].label}…`);
    let timeout;
    const timedOut = new Promise((resolve) => {
        timeout = window.setTimeout(resolve, LOAD_TIMEOUT_MS, 'timeout');
    });
    try {
        const result = await Promise.race([loadScene(key), timedOut]);
        if (request !== selection || disposed) {
            return;
        }
        if (result === 'timeout') {
            showModel(FALLBACK, `${scenes[key].label} is slow · showing fallback`);
            await loadScene(key);
            if (request !== selection || disposed) {
                return;
            }
        }
        showModel(key, 'loaded');
    } catch {
        if (request === selection && !disposed) {
            showModel(FALLBACK, `${scenes[key].label} unavailable · showing fallback`);
        }
    } finally {
        window.clearTimeout(timeout);
    }
}

function describeStats() {
    const shown = [...models].find(([, model]) => model === current)?.[0] ?? FALLBACK;
    const { label, credit } = scenes[shown];
    const lines = [
        `Outline styles · ${styleNames[params.style]}`,
        `scene      ${label} · ${credit}`,
        `state      ${state}`,
        `buffer     ${drawingSize.x}×${drawingSize.y} · dpr ${renderer.getPixelRatio()}`,
        `meshes     ${(meshes.length - 1).toLocaleString('en-US')} · triangles ${triangleCount.toLocaleString('en-US')}`,
    ];
    const animation = animations.get(current);
    if (animation) {
        lines.push(`animation  ${animation.name} · ${params.playing ? 'playing' : 'paused'}`);
    }
    if (params.style === 0) {
        lines.push('g-buffer   off (original render)');
    } else {
        lines.push(
            `g-buffer   ${capture.count.toLocaleString('en-US')} captures · ${capture.calls} draw calls`,
            `lines      ${params.width}px · ink ${params.intensity}`,
        );
    }
    return lines;
}

// The title line keeps the active style visible while the panel is collapsed.
function updateStats() {
    if (!meshes) {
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
    outline.setSize(drawingSize.x, drawingSize.y, renderer.getPixelRatio());
    camera.aspect = width / height;
    camera.zoom = Math.min(camera.aspect, 1);
    camera.updateProjectionMatrix();
    invalidateGeometry();
}

function invalidateGeometry() {
    dirty = true;
    requestRender();
}

function requestRender() {
    if (!frame && !disposed) {
        frame = requestAnimationFrame(render);
    }
}

// Static scenes render on demand. An animated scene keeps the loop running
// and recaptures the G-buffer every frame while it plays.
function render(time) {
    frame = 0;
    // Damping keeps emitting change events until the camera settles.
    controls.update();
    const animation = params.playing ? animations.get(current) : undefined;
    if (animation) {
        animation.mixer.update(Math.min((time - lastTime) / 1000, MAX_FRAME_SECONDS));
        dirty = true;
    }
    lastTime = time;
    if (params.style === 0) {
        renderer.render(scene, camera);
    } else {
        if (dirty && meshes) {
            outline.capture(renderer, scene, camera, meshes);
            capture.count++;
            capture.calls = renderer.info.render.calls;
            dirty = false;
        }
        outline.render(renderer, params);
    }
    updateStats();
    if (animation) {
        requestRender();
    }
}

function disposeModel(model) {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    model.traverse((mesh) => {
        if (mesh.isMesh) {
            geometries.add(mesh.geometry);
            for (const material of [mesh.material].flat()) {
                materials.add(material);
                Object.values(material).filter((value) => value?.isTexture).forEach((texture) => textures.add(texture));
            }
        }
    });
    textures.forEach((texture) => texture.dispose());
    materials.forEach((material) => material.dispose());
    geometries.forEach((geometry) => geometry.dispose());
}

function dispose(event) {
    if (event.persisted) {
        return;
    }
    disposed = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    controls.dispose();
    pane.dispose();
    outline.dispose();
    animations.forEach(({ mixer }) => mixer.stopAllAction());
    models.forEach(disposeModel);
    floor.geometry.dispose();
    floor.material.dispose();
    renderer.dispose();
}
