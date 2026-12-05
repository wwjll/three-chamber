import {
    ACESFilmicToneMapping,
    Box3,
    CanvasTexture,
    CylinderGeometry,
    EquirectangularReflectionMapping,
    Group,
    Mesh,
    MeshPhysicalMaterial,
    MeshStandardMaterial,
    PMREMGenerator,
    PerspectiveCamera,
    PlaneGeometry,
    PointLight,
    SRGBColorSpace,
    Scene,
    Vector3,
    WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Pane } from 'tweakpane';
import { SceneCompiler } from '../extend/path-tracing/compiler/SceneCompiler.js';
import { PathTracer } from '../extend/path-tracing/PathTracer.js';
import { getTileRect } from '../extend/path-tracing/Tiles.js';

import { getAssetURL } from '/extend/tools/Tool.js';

/**
 * Test bed for transmissive (dielectric) materials. A simple prism makes
 * refraction easy to reason about; the glTF assets add real
 * KHR_materials_transmission and KHR_materials_volume content. A point light
 * above the model adds direct light on top of the environment, and tiles split
 * each sample over several frames to keep heavy scenes responsive.
 */

const THREE_MODEL_PATH = 'https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/models/gltf/';
const KHRONOS_MODEL_PATH = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/';
const DRACO_PATH = 'https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/jsm/libs/draco/gltf/';
const modelUrls = {
    dragon: `${THREE_MODEL_PATH}DragonAttenuation.glb`,
    chess: `${KHRONOS_MODEL_PATH}ABeautifulGame/glTF/ABeautifulGame.gltf`,
};
const HDR_URL = `${getAssetURL()}hdrs/daytime.hdr`;
const RESUME_DELAY_MS = 300;
const MAX_ATTENUATION_DISTANCE = 20;
const TILE_GRID_DURATION_MS = 1500;

const statsTitle = document.querySelector('#stats-title');
const statsBody = document.querySelector('#stats-body');
const tileGrid = document.querySelector('#tile-grid');
const gltfLoader = new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .setDRACOLoader(new DRACOLoader().setDecoderPath(DRACO_PATH));
const sceneCompiler = new SceneCompiler();

const params = {
    shape: 'prism',
    bounceCount: 8,
    tilesX: 2,
    tilesY: 2,
};
const glassParams = {
    color: '#ffffff',
    transmission: 1,
    ior: 1.5,
    roughness: 0,
    thickness: 1,
    attenuationColor: '#ffffff',
    attenuationDistance: MAX_ATTENUATION_DISTANCE,
};
const lightParams = {
    enabled: true,
    brightness: 4,
    color: '#fff4e0',
    height: 1,
};
const shapeLabels = {
    prism: 'Prism',
    dragon: 'Dragon Attenuation',
    chess: 'A Beautiful Game',
};
const colorKeys = new Set(['color', 'attenuationColor']);

let renderer, scene, camera, controls, pane, pathTracer, pmremGenerator, environmentTarget, stage, pointLight;
let statsCollapsed = false;
let currentModel = null;
let currentCompiledScene = null;
let glassMaterials = [];
let loadGeneration = 0;
let modelFallback = false;
let syncingPane = false;
let cameraMoving = false;
let resumeTimer = null;
let tileGridTimer = null;

init();

function createCheckerTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const context = canvas.getContext('2d');
    const squares = 8;
    const size = canvas.width / squares;
    for (let y = 0; y < squares; y++) {
        for (let x = 0; x < squares; x++) {
            context.fillStyle = (x + y) % 2 === 0 ? '#e8e8e8' : '#3a3f4a';
            context.fillRect(x * size, y * size, size, size);
        }
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

// An upright triangular prism standing on one triangular end. Non-indexed
// vertices give every face its own flat normal, so the faces do not get
// smoothed into a rounded shape. The base lands just above the floor; a
// coplanar base would z-fight with it.
function createPrismGeometry() {
    const height = 2.4;
    const geometry = new CylinderGeometry(1, 1, height, 3, 1).translate(0, height / 2 - 0.999, 0).toNonIndexed();
    geometry.computeVertexNormals();
    return geometry;
}

function createGlassMaterial() {
    return new MeshPhysicalMaterial({ metalness: 0 });
}

// The prism sits on a checker floor so refraction visibly bends the squares.
function createPrismScene() {
    const floor = new Mesh(
        new PlaneGeometry(8, 8).rotateX(-Math.PI / 2),
        new MeshStandardMaterial({ map: createCheckerTexture(), roughness: 0.9 }),
    );
    floor.position.y = -1;
    return new Group().add(new Mesh(createPrismGeometry(), createGlassMaterial()), floor);
}

function collectGlassMaterials(model) {
    const materials = new Set();
    model.traverse((child) => {
        if (child.isMesh && child.material.isMeshPhysicalMaterial && child.material.transmission > 0) {
            materials.add(child.material);
        }
    });
    return [...materials];
}

// A loaded model keeps its authored glass, so the panel starts from it.
function readGlassParams(material) {
    Object.assign(glassParams, {
        color: `#${material.color.getHexString()}`,
        transmission: material.transmission,
        ior: material.ior,
        roughness: material.roughness,
        thickness: material.thickness,
        attenuationColor: `#${material.attenuationColor.getHexString()}`,
        attenuationDistance: Math.min(material.attenuationDistance, MAX_ATTENUATION_DISTANCE),
    });
}

function applyGlassParam(key) {
    for (const material of glassMaterials) {
        if (colorKeys.has(key)) {
            material[key].set(glassParams[key]);
        } else {
            material[key] = glassParams[key];
        }
    }
}

function fitCameraToObject(object) {
    const box = new Box3().setFromObject(object);
    const center = box.getCenter(new Vector3());
    const distance = Math.max(box.getSize(new Vector3()).length() * 0.9, 1);
    camera.position.set(center.x + distance * 0.6, center.y + distance * 0.45, center.z + distance);
    camera.near = distance / 100;
    camera.far = distance * 20;
    camera.updateProjectionMatrix();
    controls.target.copy(center);
    controls.update();
}

function compileScene() {
    stage.updateMatrixWorld(true);
    const compiledScene = sceneCompiler.compile(stage);
    pathTracer.setScene(compiledScene);
    currentCompiledScene?.dispose();
    currentCompiledScene = compiledScene;
    pathTracer.reset();
}

// The light sits above the model's top, `height` model sizes up. Its
// intensity scales with the squared distance, so `brightness` is the
// illuminance at the model's center whatever the model's scale.
function placePointLight() {
    const box = new Box3().setFromObject(currentModel);
    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3()).length();
    pointLight.position.set(center.x, box.max.y + size * lightParams.height, center.z);
    pointLight.color.set(lightParams.color);
    pointLight.intensity = lightParams.brightness * pointLight.position.distanceToSquared(center);
}

// The light is always compiled; switching it off only stops the tracer from
// sampling it, and every other setting is rewritten in place.
function updatePointLight() {
    placePointLight();
    pathTracer.setLightsEnabled(lightParams.enabled);
    if (!pathTracer.isReady()) {
        return;
    }
    currentCompiledScene.updateLights();
    pathTracer.reset();
}

async function loadShape() {
    const requestId = ++loadGeneration;
    pathTracer.setReady(false);

    let model = null;
    const modelUrl = modelUrls[params.shape];
    if (modelUrl) {
        const gltf = await gltfLoader.loadAsync(modelUrl).catch((error) => {
            console.warn(`Could not load ${shapeLabels[params.shape]}.`, error);
            return null;
        });
        if (requestId !== loadGeneration) {
            return;
        }
        model = gltf?.scene ?? null;
    }
    modelFallback = Boolean(modelUrl) && !model;
    model ??= createPrismScene();

    if (currentModel) {
        stage.remove(currentModel);
    }
    currentModel = model;
    stage.add(currentModel);

    glassMaterials = collectGlassMaterials(currentModel);
    if (glassMaterials.length === 0) {
        currentModel.traverse((child) => {
            if (child.isMesh && child.material.isMeshPhysicalMaterial) {
                glassMaterials.push(child.material);
            }
        });
    }
    // Loaded models keep each material's authored glass; the panel shows the
    // first one and only overwrites the parameter being edited.
    if (modelUrl && !modelFallback) {
        readGlassParams(glassMaterials[0]);
        syncingPane = true;
        pane.refresh();
        syncingPane = false;
    } else {
        Object.keys(glassParams).forEach(applyGlassParam);
    }

    fitCameraToObject(currentModel);
    placePointLight();
    compileScene();
    cameraMoving = false;
}

function describeStats() {
    const shapeLabel = modelFallback
        ? `${shapeLabels[params.shape]} could not load. Showing Prism.`
        : shapeLabels[params.shape];
    const lines = [
        shapeLabel,
        `samples    ${pathTracer.samples.toLocaleString('en-US')} · bounces ${params.bounceCount}`,
        `tiles      ${pathTracer.tilesX}×${pathTracer.tilesY} · next ${pathTracer.tileIndex + 1}/${pathTracer.tileCount}`,
    ];
    if (currentCompiledScene) {
        const { triangleCount, materialCount, bvhBuildMs, nodeCount, maxDepth } = currentCompiledScene.stats;
        lines.push(
            `triangles  ${triangleCount.toLocaleString('en-US')} · materials ${materialCount}`,
            `bvh        build ${bvhBuildMs.toFixed(1)} ms · nodes ${nodeCount.toLocaleString('en-US')} · depth ${maxDepth}`,
        );
    }
    lines.push(
        `glass      ${glassMaterials.length} material${glassMaterials.length === 1 ? '' : 's'}`,
        `           transmission ${glassParams.transmission.toFixed(2)} · ior ${glassParams.ior.toFixed(2)} · roughness ${glassParams.roughness.toFixed(2)}`,
        `           thickness ${glassParams.thickness.toFixed(2)} · attenuation ${glassParams.attenuationColor} at ${glassParams.attenuationDistance.toFixed(1)}`,
        lightParams.enabled
            ? `light      brightness ${lightParams.brightness.toFixed(1)} · height ${lightParams.height.toFixed(2)}× size`
            : 'light      off',
    );
    return lines;
}

// The title line keeps the shape visible while the panel is collapsed.
function updateStats() {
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

// A pass over a few tiles finishes within a few frames, too fast to see the
// grid, so a grid change outlines and numbers the tiles for a moment.
function flashTileGrid() {
    const { tilesX, tilesY, tileCount, traceRenderTarget: { width, height } } = pathTracer;
    const pixelRatio = renderer.getPixelRatio();
    tileGrid.replaceChildren(...Array.from({ length: tileCount }, (_, index) => {
        const rect = getTileRect(index, tilesX, tilesY, width, height);
        const cell = document.createElement('div');
        cell.textContent = `${index + 1}`;
        Object.assign(cell.style, {
            left: `${rect.x / pixelRatio}px`,
            top: `${(height - rect.y - rect.height) / pixelRatio}px`,
            width: `${rect.width / pixelRatio}px`,
            height: `${rect.height / pixelRatio}px`,
        });
        return cell;
    }));
    tileGrid.hidden = false;
    window.clearTimeout(tileGridTimer);
    tileGridTimer = window.setTimeout(() => {
        tileGrid.hidden = true;
    }, TILE_GRID_DURATION_MS);
}

function initPane() {
    pane = new Pane({ title: 'Transmission' });
    statsTitle.addEventListener('click', toggleStatsPanel);
    pane.addButton({ title: 'Collapse / expand stats' }).on('click', toggleStatsPanel);

    const sceneFolder = pane.addFolder({ title: 'Scene' });
    sceneFolder
        .addBinding(params, 'shape', {
            label: 'Shape',
            options: Object.fromEntries(Object.entries(shapeLabels).map(([shape, label]) => [label, shape])),
        })
        .on('change', loadShape);
    sceneFolder
        .addBinding(params, 'bounceCount', { label: 'Bounces', min: 1, max: 8, step: 1 })
        .on('change', () => {
            pathTracer.setBounce(params.bounceCount);
            pathTracer.reset();
        });
    for (const [key, label] of [['tilesX', 'Tiles X'], ['tilesY', 'Tiles Y']]) {
        sceneFolder
            .addBinding(params, key, { label, min: 1, max: 8, step: 1 })
            .on('change', () => {
                pathTracer.setTiles(params.tilesX, params.tilesY);
                pathTracer.reset();
                flashTileGrid();
            });
    }

    const glassFolder = pane.addFolder({ title: 'Glass' });
    const glassBindings = [
        ['color', { label: 'Color' }],
        ['transmission', { label: 'Transmission', min: 0, max: 1, step: 0.01 }],
        ['ior', { label: 'IOR', min: 1, max: 2.5, step: 0.01 }],
        ['roughness', { label: 'Roughness', min: 0, max: 1, step: 0.01 }],
        ['thickness', { label: 'Thickness', min: 0, max: 5, step: 0.05 }],
        ['attenuationColor', { label: 'Atten. Color' }],
        ['attenuationDistance', { label: 'Atten. Dist', min: 0.1, max: MAX_ATTENUATION_DISTANCE, step: 0.1 }],
    ];
    for (const [key, options] of glassBindings) {
        glassFolder.addBinding(glassParams, key, options).on('change', () => {
            if (syncingPane) {
                return;
            }
            applyGlassParam(key);
            if (pathTracer.isReady()) {
                currentCompiledScene.updateMaterials();
                pathTracer.reset();
            }
        });
    }

    const lightFolder = pane.addFolder({ title: 'Point Light' });
    lightFolder.addBinding(lightParams, 'enabled', { label: 'On' }).on('change', updatePointLight);
    lightFolder
        .addBinding(lightParams, 'brightness', { label: 'Brightness', min: 0, max: 20, step: 0.1 })
        .on('change', updatePointLight);
    lightFolder.addBinding(lightParams, 'color', { label: 'Color' }).on('change', updatePointLight);
    lightFolder
        .addBinding(lightParams, 'height', { label: 'Height', min: 0.25, max: 3, step: 0.05 })
        .on('change', updatePointLight);
}

function initEvents() {
    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        pathTracer.reset();
        pathTracer.setSize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
    });

    window.addEventListener('beforeunload', () => {
        pathTracer.dispose();
        currentCompiledScene?.dispose();
        environmentTarget?.dispose();
        pmremGenerator.dispose();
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

    if (cameraMoving || !pathTracer.isReady()) {
        pathTracer.renderRasterFallback();
    } else {
        pathTracer.update();
    }
    updateStats();
}

async function init() {
    renderer = new WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.autoClear = false;
    document.body.appendChild(renderer.domElement);
    pmremGenerator = new PMREMGenerator(renderer);

    scene = new Scene();
    pointLight = new PointLight();
    stage = new Group().add(pointLight);
    scene.add(stage);
    camera = new PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
    controls = new OrbitControls(camera, renderer.domElement);

    pathTracer = new PathTracer(renderer, scene, camera);
    pathTracer.setRasterFallbackRenderer(({ renderer: rasterRenderer, scene: rasterScene, camera: rasterCamera }) => {
        rasterRenderer.setRenderTarget(null);
        rasterRenderer.clear();
        rasterRenderer.render(rasterScene, rasterCamera);
    });
    pathTracer.setSize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
    pathTracer.setBounce(params.bounceCount);
    pathTracer.setTiles(params.tilesX, params.tilesY);

    const envTexture = await new HDRLoader().loadAsync(HDR_URL);
    envTexture.mapping = EquirectangularReflectionMapping;
    environmentTarget = pmremGenerator.fromEquirectangular(envTexture);
    scene.background = envTexture;
    scene.environment = environmentTarget.texture;
    pathTracer.setHdrTexture(envTexture);

    initPane();
    initEvents();
    await loadShape();
    animate();
}
