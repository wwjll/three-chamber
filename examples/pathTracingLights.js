import {
    ACESFilmicToneMapping,
    BoxGeometry,
    Color,
    CylinderGeometry,
    DataTexture,
    DoubleSide,
    EquirectangularReflectionMapping,
    ExtrudeGeometry,
    FloatType,
    Group,
    LatheGeometry,
    Mesh,
    MeshPhysicalMaterial,
    MeshStandardMaterial,
    PCFShadowMap,
    PerspectiveCamera,
    PointLight,
    RGBAFormat,
    RectAreaLight,
    Scene,
    Shape,
    SphereGeometry,
    SpotLight,
    Vector2,
    Vector3,
    WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RectAreaLightHelper } from 'three/examples/jsm/helpers/RectAreaLightHelper.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { Pane } from 'tweakpane';
import { SceneCompiler } from '../extend/path-tracing/compiler/SceneCompiler.js';
import { PathTracer } from '../extend/path-tracing/PathTracer.js';

/**
 * Analytic lights in a closed procedural room laid out like Veach's
 * bidirectional test scene: a desk lamp hides a spot light in its shade and
 * aims it through a glass egg, a floor lamp hides a point light in an upward
 * bowl, so that lamp reaches the room mostly through the ceiling, and a wall
 * panel puts a rect light on the back wall in front of its fixture. There is
 * no sky; every bit of light comes from the lamps. The raster view lights the
 * same scene with the same three.js lights as a reference.
 */

const RESUME_DELAY_MS = 300;

// Interior extent of the room in metres; the walls are boxes outside it.
const ROOM = { width: 5, height: 2.8, depth: 5, wall: 0.1 };
const TABLE = { z: -0.9, width: 2.2, depth: 1, height: 0.75, top: 0.05, corner: 0.2 };
const EGG = { x: -0.25, radius: 0.15, stretch: 1.3, taper: 0.12, tilt: -0.3 };
const DESK_LAMP = { x: 0.45, z: -0.75 };
const FLOOR_LAMP = { x: -1.9, z: -1.9, height: 1.75, bowlRadius: 0.26 };
// The panel's emitting face is the rect light; the fixture is a shallow box
// on the back wall just behind it.
const WALL_PANEL = { x: 1, y: 1.85, width: 0.9, height: 0.3, depth: 0.04, rim: 0.04 };
// The view stays close to the fixed front shot: a small orbit around the
// table (radians), a little zoom, and no panning.
const VIEW = {
    position: new Vector3(0, 1.35, 2),
    target: new Vector3(0, 1, -1),
    azimuthRange: 0.25,
    polarRange: 0.12,
    zoomIn: 0.75,
    zoomOut: 1.05,
};

const statsElement = document.querySelector('#stats');
const sceneCompiler = new SceneCompiler();

const params = {
    view: 'path',
    showStats: true,
    bounceCount: 6,
    exposure: 1,
    renderScale: 0.75,
    tiles: 2,
    caustics: true,
    photonGrid: 256,
};
const lightParams = {
    desk: { label: 'Desk lamp (spot)', enabled: true, intensity: 6, max: 30, color: '#ffe9c7' },
    floor: { label: 'Floor lamp (point)', enabled: true, intensity: 3, max: 40, color: '#ffd9a8' },
    panel: { label: 'Wall panel (rect)', enabled: true, intensity: 30, max: 200, color: '#f4f8ff' },
};
// The spot sits inside the shade; past about 36 degrees its cone would
// reach the shade wall.
const spotParams = { angle: 30, penumbra: 0.3 };

let renderer, scene, camera, controls, pathTracer, room, lights, rectHelper;
let currentCompiledScene = null;
let cameraMoving = false;
let resumeTimer = null;

init();

function createBox(width, height, depth, x, y, z, material) {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), material);
    mesh.position.set(x, y, z);
    return mesh;
}

function createRod(start, end, radius, material) {
    const direction = new Vector3().subVectors(end, start);
    const rod = new Mesh(new CylinderGeometry(radius, radius, direction.length(), 16), material);
    rod.position.addVectors(start, end).multiplyScalar(0.5);
    rod.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize());
    return rod;
}

function createBlackSky() {
    const texture = new DataTexture(new Float32Array([0, 0, 0, 1]), 1, 1, RGBAFormat, FloatType);
    texture.mapping = EquirectangularReflectionMapping;
    texture.needsUpdate = true;
    return texture;
}

// Walls, floor, and ceiling are closed boxes, so every surface seen from
// inside has a back side and nothing depends on single-sided faces.
function createShell() {
    const { width, height, depth, wall } = ROOM;
    const outerWidth = width + 2 * wall;
    const outerDepth = depth + 2 * wall;
    const wallMaterial = new MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.9 });
    const floorMaterial = new MeshStandardMaterial({ color: 0xe2e2e2, roughness: 0.8 });
    return new Group().add(
        createBox(outerWidth, wall, outerDepth, 0, -wall / 2, 0, floorMaterial),
        createBox(outerWidth, wall, outerDepth, 0, height + wall / 2, 0, wallMaterial),
        createBox(outerWidth, height, wall, 0, height / 2, -depth / 2 - wall / 2, wallMaterial),
        createBox(outerWidth, height, wall, 0, height / 2, depth / 2 + wall / 2, wallMaterial),
        createBox(wall, height, depth, -width / 2 - wall / 2, height / 2, 0, wallMaterial),
        createBox(wall, height, depth, width / 2 + wall / 2, height / 2, 0, wallMaterial),
    );
}

function createRoundedSlab(width, depth, thickness, corner, material) {
    const halfWidth = width / 2;
    const halfDepth = depth / 2;
    const shape = new Shape()
        .moveTo(-halfWidth + corner, -halfDepth)
        .lineTo(halfWidth - corner, -halfDepth)
        .quadraticCurveTo(halfWidth, -halfDepth, halfWidth, -halfDepth + corner)
        .lineTo(halfWidth, halfDepth - corner)
        .quadraticCurveTo(halfWidth, halfDepth, halfWidth - corner, halfDepth)
        .lineTo(-halfWidth + corner, halfDepth)
        .quadraticCurveTo(-halfWidth, halfDepth, -halfWidth, halfDepth - corner)
        .lineTo(-halfWidth, -halfDepth + corner)
        .quadraticCurveTo(-halfWidth, -halfDepth, -halfWidth + corner, -halfDepth);
    const geometry = new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 12 });
    // The slab has one material, so the cap and side groups are dropped.
    geometry.clearGroups();
    geometry.rotateX(-Math.PI / 2);
    return new Mesh(geometry, material);
}

// A rounded top on two crossed legs standing on a plinth.
function createTable() {
    const material = new MeshStandardMaterial({ color: 0x262626, roughness: 0.3 });
    const top = createRoundedSlab(TABLE.width, TABLE.depth, TABLE.top, TABLE.corner, material);
    top.position.set(0, TABLE.height - TABLE.top, TABLE.z);

    const plinth = { width: 0.9, height: 0.12, depth: 0.5 };
    const legBottom = plinth.height;
    const legTop = TABLE.height - TABLE.top;
    const legLean = 0.65;
    const legLength = (legTop - legBottom) / Math.cos(legLean);
    const table = new Group().add(
        top,
        createBox(plinth.width, plinth.height, plinth.depth, 0, plinth.height / 2, TABLE.z, material),
    );
    for (const side of [-1, 1]) {
        const leg = createBox(0.09, legLength, 0.42, 0, (legTop + legBottom) / 2, TABLE.z, material);
        leg.rotation.z = side * legLean;
        table.add(leg);
    }
    return table;
}

// A solid glass egg: a lathe profile that is longer than it is wide and
// narrower toward the top, tilted a little and resting on the table.
function createEgg() {
    const { radius, stretch, taper, tilt } = EGG;
    const steps = 64;
    const profile = [];
    for (let i = 0; i <= steps; i++) {
        const angle = -Math.PI / 2 + Math.PI * i / steps;
        const height = Math.sin(angle);
        const width = i === 0 || i === steps ? 0 : radius * Math.cos(angle) * (1 - taper * height);
        profile.push(new Vector2(width, radius * stretch * height));
    }
    const geometry = new LatheGeometry(profile, 96).rotateZ(tilt);
    geometry.computeBoundingBox();

    const egg = new Mesh(geometry, new MeshPhysicalMaterial({
        color: 0xffffff,
        metalness: 0,
        roughness: 0,
        transmission: 1,
        thickness: 0.3,
        ior: 1.5,
    }));
    egg.position.set(EGG.x, TABLE.height - geometry.boundingBox.min.y, TABLE.z);
    return egg;
}

// Joint positions shared by the lamp geometry and its spot light. The head
// aims the shade through the egg, so the egg focuses part of the beam into a
// caustic on the table behind it.
function getDeskLampFrame() {
    const base = new Vector3(DESK_LAMP.x, TABLE.height, DESK_LAMP.z);
    const head = base.clone().add(new Vector3(-0.03, 0.45, 0));
    const aim = new Vector3(EGG.x, TABLE.height, TABLE.z);
    return {
        base,
        pivot: base.clone().add(new Vector3(0, 0.03, 0)),
        elbow: base.clone().add(new Vector3(0.17, 0.26, 0)),
        head,
        aim,
        axis: aim.clone().sub(head).normalize(),
    };
}

function createDeskLamp() {
    const chrome = new MeshStandardMaterial({ color: 0xe0e0e0, metalness: 1, roughness: 0.12 });
    const shadeMaterial = new MeshStandardMaterial({ color: 0xcfcfcf, roughness: 0.4, side: DoubleSide });
    const { base, pivot, elbow, head, axis } = getDeskLampFrame();

    const foot = new Mesh(new CylinderGeometry(0.11, 0.12, 0.02, 48), chrome);
    foot.position.copy(base).add(new Vector3(0, 0.01, 0));
    const joint = new Mesh(new SphereGeometry(0.015, 16, 8), chrome);
    joint.position.copy(elbow);
    const housing = new Mesh(new SphereGeometry(0.038, 32, 16), shadeMaterial);
    housing.position.copy(head);

    // An open cone whose wide end faces along the lamp axis.
    const shadeLength = 0.14;
    const shade = new Mesh(new CylinderGeometry(0.035, 0.075, shadeLength, 48, 1, true), shadeMaterial);
    shade.quaternion.setFromUnitVectors(new Vector3(0, -1, 0), axis);
    shade.position.copy(head).addScaledVector(axis, shadeLength / 2);

    return new Group().add(
        foot,
        createRod(pivot, elbow, 0.008, chrome),
        createRod(elbow, head, 0.008, chrome),
        joint,
        housing,
        shade,
    );
}

// A pole with an open chrome bowl on top; the lamp's light sits in the bowl.
function createFloorLamp() {
    const chrome = new MeshStandardMaterial({ color: 0xe0e0e0, metalness: 1, roughness: 0.12, side: DoubleSide });
    const { x, z, height, bowlRadius } = FLOOR_LAMP;

    const foot = new Mesh(new CylinderGeometry(0.2, 0.22, 0.03, 48), chrome);
    foot.position.set(x, 0.015, z);
    const bowl = new Mesh(new SphereGeometry(bowlRadius, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), chrome);
    bowl.position.set(x, height, z);

    return new Group().add(
        foot,
        createRod(new Vector3(x, 0.03, z), new Vector3(x, height - bowlRadius + 0.01, z), 0.012, chrome),
        bowl,
    );
}

function createWallPanel() {
    const { x, y, width, height, depth, rim } = WALL_PANEL;
    const material = new MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.5 });
    return createBox(width + 2 * rim, height + 2 * rim, depth, x, y, -ROOM.depth / 2 + depth / 2, material);
}

// Point and spot lights keep three.js's physical falloff (decay 2, no
// cutoff distance), which the tracer requires.
function createLights() {
    const { head, axis, aim } = getDeskLampFrame();
    const desk = new SpotLight();
    desk.position.copy(head).addScaledVector(axis, 0.045);
    desk.target.position.copy(aim);
    desk.castShadow = true;

    const floor = new PointLight();
    floor.position.set(FLOOR_LAMP.x, FLOOR_LAMP.height - 0.08, FLOOR_LAMP.z);
    floor.castShadow = true;

    // A rect light emits along its local -Z; half a turn about Y it faces
    // into the room, a hair in front of the fixture.
    const panel = new RectAreaLight(0xffffff, 1, WALL_PANEL.width, WALL_PANEL.height);
    panel.position.set(WALL_PANEL.x, WALL_PANEL.y, -ROOM.depth / 2 + WALL_PANEL.depth + 0.002);
    panel.rotation.y = Math.PI;

    return { desk, floor, panel };
}

function applyLightParams() {
    for (const [key, light] of Object.entries(lights)) {
        const { enabled, intensity, color } = lightParams[key];
        light.visible = enabled;
        light.intensity = intensity;
        light.color.set(color);
    }
    lights.desk.angle = spotParams.angle * Math.PI / 180;
    lights.desk.penumbra = spotParams.penumbra;
    rectHelper.visible = lightParams.panel.enabled;
}

function createRoom() {
    lights = createLights();
    room = new Group().add(
        createShell(),
        createTable(),
        createEgg(),
        createDeskLamp(),
        createFloorLamp(),
        createWallPanel(),
    );
    room.add(...Object.values(lights), lights.desk.target);
    // The helper only draws the light in the raster view; it stays outside
    // the compiled root so the tracer does not see it as geometry.
    rectHelper = new RectAreaLightHelper(lights.panel);
    scene.add(room, rectHelper);
}

function compileScene() {
    room.updateMatrixWorld(true);
    const compiledScene = sceneCompiler.compile(room);
    pathTracer.setScene(compiledScene);
    currentCompiledScene?.dispose();
    currentCompiledScene = compiledScene;
    pathTracer.reset();
}

function updateLights() {
    applyLightParams();
    currentCompiledScene.updateLights();
    pathTracer.reset();
}

function applyCausticPass() {
    pathTracer.setCausticPass(params.caustics, params.photonGrid);
}

// The trace runs at a fraction of the device resolution; the output is
// scaled up to the canvas. Fewer pixels is the main lever on sample rate.
function applySize() {
    pathTracer.setSize(window.innerWidth, window.innerHeight, window.devicePixelRatio * params.renderScale);
    pathTracer.reset();
}

function describeStats() {
    const view = params.view === 'path' ? 'path traced' : 'raster reference (three.js)';
    const lines = [`Analytic lights · ${view}`];
    if (params.view === 'path') {
        const { width, height } = pathTracer.traceRenderTarget;
        lines.push(
            `samples    ${pathTracer.samples.toLocaleString('en-US')} · bounces ${params.bounceCount}`,
            `trace      ${width}×${height} · tiles ${params.tiles}×${params.tiles}`,
        );
        if (params.caustics) {
            const photons = pathTracer.causticPasses * pathTracer.photonCount;
            lines.push(`caustics   ${pathTracer.causticPasses.toLocaleString('en-US')} passes · ${photons.toLocaleString('en-US')} photons`);
        } else {
            lines.push('caustics   off');
        }
    }
    if (currentCompiledScene) {
        const { triangleCount, materialCount, lightCount } = currentCompiledScene.stats;
        lines.push(
            `triangles  ${triangleCount.toLocaleString('en-US')} · materials ${materialCount}`,
            `lights     ${lightCount}`,
        );
    }
    return lines.join('\n');
}

function initPane() {
    const pane = new Pane({ title: 'Lights' });

    const sceneFolder = pane.addFolder({ title: 'Scene' });
    sceneFolder
        .addBinding(params, 'view', {
            label: 'View',
            options: { 'Path traced': 'path', 'Raster reference': 'raster' },
        })
        .on('change', () => pathTracer.reset());
    sceneFolder
        .addBinding(params, 'showStats', { label: 'Show stats' })
        .on('change', ({ value }) => {
            statsElement.hidden = !value;
        });
    sceneFolder
        .addBinding(params, 'bounceCount', { label: 'Bounces', min: 1, max: 10, step: 1 })
        .on('change', () => {
            pathTracer.setBounce(params.bounceCount);
            pathTracer.reset();
        });
    sceneFolder
        .addBinding(params, 'exposure', { label: 'Exposure', min: 0.1, max: 4, step: 0.05 })
        .on('change', () => {
            pathTracer.setOutputExposure(params.exposure);
            renderer.toneMappingExposure = params.exposure;
        });
    sceneFolder
        .addBinding(params, 'renderScale', {
            label: 'Resolution',
            options: { '100%': 1, '75%': 0.75, '50%': 0.5 },
        })
        .on('change', applySize);
    // Tiles split one sample across several frames. They keep each frame
    // short so the page stays responsive; they do not raise the sample rate.
    sceneFolder
        .addBinding(params, 'tiles', { label: 'Tiles', min: 1, max: 4, step: 1 })
        .on('change', () => {
            pathTracer.setTiles(params.tiles);
            pathTracer.reset();
        });

    const causticFolder = pane.addFolder({ title: 'Caustic pass' });
    causticFolder.addBinding(params, 'caustics', { label: 'On' }).on('change', applyCausticPass);
    causticFolder
        .addBinding(params, 'photonGrid', {
            label: 'Photon grid',
            options: { '128²': 128, '256²': 256, '512²': 512 },
        })
        .on('change', applyCausticPass);

    // Switching a light on or off changes the light count, which needs a
    // new compile; every other light setting is rewritten in place.
    for (const [key, settings] of Object.entries(lightParams)) {
        const folder = pane.addFolder({ title: settings.label });
        folder.addBinding(settings, 'enabled', { label: 'On' }).on('change', () => {
            applyLightParams();
            compileScene();
        });
        folder.addBinding(settings, 'intensity', { label: 'Intensity', min: 0, max: settings.max, step: 0.1 })
            .on('change', updateLights);
        folder.addBinding(settings, 'color', { label: 'Color' }).on('change', updateLights);

        if (key === 'desk') {
            folder.addBinding(spotParams, 'angle', { label: 'Angle', min: 5, max: 36, step: 1 }).on('change', updateLights);
            folder.addBinding(spotParams, 'penumbra', { label: 'Penumbra', min: 0, max: 1, step: 0.01 }).on('change', updateLights);
        }
    }
}

function initControls() {
    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(VIEW.target);
    controls.enablePan = false;
    const distance = VIEW.position.distanceTo(VIEW.target);
    controls.minDistance = distance * VIEW.zoomIn;
    controls.maxDistance = distance * VIEW.zoomOut;
    controls.update();

    const azimuth = controls.getAzimuthalAngle();
    const polar = controls.getPolarAngle();
    controls.minAzimuthAngle = azimuth - VIEW.azimuthRange;
    controls.maxAzimuthAngle = azimuth + VIEW.azimuthRange;
    controls.minPolarAngle = polar - VIEW.polarRange;
    controls.maxPolarAngle = polar + VIEW.polarRange;
}

function initEvents() {
    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        applySize();
    });

    window.addEventListener('beforeunload', () => {
        pathTracer.dispose();
        currentCompiledScene?.dispose();
    });

    // While the camera moves the raster view stands in, so dragging stays
    // smooth; tracing restarts shortly after the drag ends.
    controls.addEventListener('change', () => {
        window.clearTimeout(resumeTimer);
        cameraMoving = true;
        pathTracer.reset();
    });
    controls.addEventListener('end', () => {
        resumeTimer = window.setTimeout(() => {
            cameraMoving = false;
            pathTracer.reset();
        }, RESUME_DELAY_MS);
    });
}

function animate() {
    requestAnimationFrame(animate);

    if (params.view === 'raster' || cameraMoving || !pathTracer.isReady()) {
        pathTracer.renderRasterFallback();
    } else {
        pathTracer.update();
    }
    if (params.showStats) {
        statsElement.textContent = describeStats();
    }
}

function init() {
    renderer = new WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = params.exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.autoClear = false;
    document.body.appendChild(renderer.domElement);
    RectAreaLightUniformsLib.init();

    scene = new Scene();
    scene.background = new Color(0x000000);
    camera = new PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.05, 30);
    camera.position.copy(VIEW.position);
    initControls();

    pathTracer = new PathTracer(renderer, scene, camera);
    pathTracer.setRasterFallbackRenderer(({ renderer: rasterRenderer, scene: rasterScene, camera: rasterCamera }) => {
        rasterRenderer.setRenderTarget(null);
        rasterRenderer.clear();
        rasterRenderer.render(rasterScene, rasterCamera);
    });
    applySize();
    pathTracer.setTiles(params.tiles);
    pathTracer.setBounce(params.bounceCount);
    pathTracer.setOutputExposure(params.exposure);
    pathTracer.setHdrTexture(createBlackSky());

    createRoom();
    applyLightParams();
    room.traverse((child) => {
        if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
        }
    });

    initPane();
    initEvents();
    compileScene();
    applyCausticPass();
    animate();
}
