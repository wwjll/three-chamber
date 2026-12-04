import {
    ACESFilmicToneMapping,
    AnimationMixer,
    Box3,
    EquirectangularReflectionMapping,
    Group,
    MathUtils,
    Mesh,
    MeshStandardMaterial,
    NoToneMapping,
    PerspectiveCamera,
    PlaneGeometry,
    PMREMGenerator,
    ReinhardToneMapping,
    Scene,
    Sphere,
    Timer,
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
import { defaultRebuildThreshold } from '../extend/path-tracing/SceneGenerator.js';
import { createAnimatedTube } from '../extend/tools/AnimatedTube.js';

import { getAssetURL } from '/extend/tools/Tool.js'

const assetUrl = getAssetURL();
const THREE_MODEL_PATH = 'https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/models/gltf/';
const KHRONOS_MODEL_PATH = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/';
const DRACO_PATH = 'https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/jsm/libs/draco/gltf/';
const FALLBACK_MODEL = 'Generated tube';
const models = {
    BrainStem: { url: `${KHRONOS_MODEL_PATH}BrainStem/glTF-Binary/BrainStem.glb` },
    Michelle: { url: `${THREE_MODEL_PATH}Michelle.glb`, clip: 'SambaDance' },
    [FALLBACK_MODEL]: { url: null },
};
const modelOptions = Object.fromEntries(Object.keys(models).map((name) => [name, name]));
const hdrAssetPaths = {
    KiaraNoon: 'hdrs/kiara_5_noon_2k.hdr',
    Daytime: 'hdrs/daytime.hdr',
};
const hdrOptions = Object.fromEntries(Object.keys(hdrAssetPaths).map((name) => [name, name]));
const updateOptions = {
    'Refit (rebuild at threshold)': 'refit',
    'Rebuild every frame': 'rebuild',
};
const outputToneMappingValues = {
    none: 0,
    reinhard: 1,
    aces: 2,
};
const outputToneMappingOptions = {
    None: 'none',
    Reinhard: 'reinhard',
    ACES: 'aces',
};
const rasterToneMappings = {
    none: NoToneMapping,
    reinhard: ReinhardToneMapping,
    aces: ACESFilmicToneMapping,
};
const viewDirection = new Vector3(0.45, 0.3, 1).normalize();
const playButtonTitles = {
    playing: 'Render (path trace)',
    paused: 'Play (raster)',
};
const statsRefreshIntervalMs = 250;
const sampleRateWindowMs = 500;
const bytesPerTexel = 16;

const gltfLoader = new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .setDRACOLoader(new DRACOLoader().setDecoderPath(DRACO_PATH));
const hdrLoader = new HDRLoader();
const sceneCompiler = new SceneCompiler();
const statsTitle = document.querySelector('#stats-title');
const statsBody = document.querySelector('#stats-body');
const timer = new Timer();
timer.connect(document);

const params = {
    model: 'BrainStem',
    environment: 'Daytime',
    play: true,
    speed: 1,
    clip: 0,
    update: 'refit',
    rebuildThreshold: defaultRebuildThreshold,
    bounceCount: 2,
    samplesPerFrame: 1,
    renderScale: 1,
    toneMapping: 'none',
    exposure: 1,
};

let renderer, scene, camera, controls, pane, animationFolder, clipBinding, playButton, pmremGenerator;
let pathTracer;
let environmentTexture = null;
let environmentTarget = null;
// { name, requested, root, model, mixer, clips, compiledScene }
let current = null;
let loadGeneration = 0;
let animationFrame = 0;
let statsCollapsed = false;
let lastStatsRefresh = 0;
const loadStats = {
    loading: true,
    loadMs: 0,
    compileMs: 0,
    setSceneMs: 0,
};
const sampleRate = {
    traced: 0,
    windowStart: 0,
    windowTraced: 0,
    perSecond: 0,
};
// Sums over the updates and traced frames since the last panel refresh.
// The means keep their last values while the animation is paused.
let frameWindow = createFrameWindow();
let updateMeans = null;
let traceMeanMs = null;
let updateTotals = createUpdateTotals();

init();

function createFrameWindow() {
    return {
        updates: 0,
        collectMs: 0,
        refitMs: 0,
        encodeMs: 0,
        updateMs: 0,
        rebuilds: 0,
        rebuildMs: 0,
        traces: 0,
        traceMs: 0,
    };
}

function createUpdateTotals() {
    return { updates: 0, rebuilds: 0, lastRebuildMs: 0, last: null };
}

function createFloor(bounds) {
    const size = bounds.getSize(new Vector3());
    const center = bounds.getCenter(new Vector3());
    const extent = 4 * Math.max(size.x, size.y, size.z);
    const floor = new Mesh(
        new PlaneGeometry(extent, extent),
        new MeshStandardMaterial({ color: 0xa0a0a0, metalness: 1, roughness: 0.25 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(center.x, bounds.min.y, center.z);
    return floor;
}

function frameCamera(bounds) {
    const sphere = bounds.getBoundingSphere(new Sphere());
    const distance = 1.15 * sphere.radius / Math.sin(MathUtils.degToRad(camera.fov / 2));
    controls.target.copy(sphere.center);
    camera.position.copy(sphere.center).addScaledVector(viewDirection, distance);
    camera.near = distance / 100;
    camera.far = distance * 20;
    camera.updateProjectionMatrix();
    controls.update();
}

function disposeObject(root) {
    root.traverse((object) => {
        if (!object.isMesh) {
            return;
        }
        object.geometry.dispose();
        for (const material of [object.material].flat()) {
            for (const value of Object.values(material)) {
                if (value?.isTexture) {
                    value.dispose();
                }
            }
            material.dispose();
        }
    });
}

function disposeCurrent() {
    scene.remove(current.root);
    current.mixer.stopAllAction();
    current.mixer.uncacheRoot(current.model);
    current.compiledScene.dispose();
    disposeObject(current.root);
}

function applyOutputSettings() {
    pathTracer.setOutputToneMapping(outputToneMappingValues[params.toneMapping]);
    pathTracer.setOutputExposure(params.exposure);
    renderer.toneMapping = rasterToneMappings[params.toneMapping];
    renderer.toneMappingExposure = params.exposure;
}

function applyRenderSize() {
    pathTracer.camera.aspect = window.innerWidth / window.innerHeight;
    pathTracer.camera.updateProjectionMatrix();
    pathTracer.setSize(window.innerWidth, window.innerHeight, window.devicePixelRatio * params.renderScale);
    pathTracer.reset();
}

function resetUpdateStats() {
    frameWindow = createFrameWindow();
    updateMeans = null;
    updateTotals = createUpdateTotals();
}

function recordUpdate(result) {
    frameWindow.updates++;
    for (const key of ['collectMs', 'refitMs', 'encodeMs', 'updateMs']) {
        frameWindow[key] += result[key];
    }
    if (result.rebuilt) {
        frameWindow.rebuilds++;
        frameWindow.rebuildMs += result.rebuildMs;
        updateTotals.rebuilds++;
        updateTotals.lastRebuildMs = result.rebuildMs;
    }
    updateTotals.updates++;
    updateTotals.last = result;
}

// Advances the animation, then re-collects, refits or rebuilds, and
// re-encodes the geometry. The textures stay bound, so the path tracer only
// restarts accumulation.
function stepAnimation(delta) {
    current.mixer.update(delta);
    recordUpdate(current.compiledScene.updateGeometry({
        rebuildThreshold: params.rebuildThreshold,
        alwaysRebuild: params.update === 'rebuild',
    }));
    pathTracer.reset();
}

function playClip() {
    current.mixer.stopAllAction();
    current.mixer.clipAction(current.clips[params.clip]).play();
}

function refreshClipBinding() {
    clipBinding?.dispose();
    const options = Object.fromEntries(current.clips.map((clip, index) => [clip.name || `Clip ${index + 1}`, index]));
    clipBinding = animationFolder
        .addBinding(params, 'clip', { label: 'Clip', options, index: 2 })
        .on('change', () => {
            playClip();
            resetUpdateStats();
            stepAnimation(0);
        });
}

async function loadEnvironment() {
    const texture = await hdrLoader.loadAsync(assetUrl + hdrAssetPaths[params.environment]);
    texture.mapping = EquirectangularReflectionMapping;
    environmentTarget?.dispose();
    environmentTexture?.dispose();
    environmentTexture = texture;
    environmentTarget = pmremGenerator.fromEquirectangular(texture);
    scene.background = texture;
    scene.environment = environmentTarget.texture;
    pathTracer.setHdrTexture(texture);
    pathTracer.reset();
}

async function loadModel() {
    const request = ++loadGeneration;
    const requested = params.model;
    const { url } = models[requested];
    loadStats.loading = true;
    statsBody.textContent = `Loading ${requested}…`;

    const loadStart = performance.now();
    const gltf = url && await gltfLoader.loadAsync(url).catch((error) => {
        console.warn(`Could not load ${requested}; showing ${FALLBACK_MODEL}.`, error);
        return null;
    });
    const loadMs = performance.now() - loadStart;
    if (request !== loadGeneration) {
        if (gltf) {
            disposeObject(gltf.scene);
        }
        return;
    }

    const name = gltf ? requested : FALLBACK_MODEL;
    const loaded = gltf
        ? { root: gltf.scene, animations: gltf.animations }
        : createAnimatedTube(new MeshStandardMaterial({ color: 0x40a8a0, metalness: 0.35, roughness: 0.3 }));
    const { root: model, animations: clips } = loaded;
    const mixer = new AnimationMixer(model);
    params.clip = Math.max(0, clips.findIndex((clip) => clip.name === models[name].clip));
    mixer.clipAction(clips[params.clip]).play();
    mixer.update(0);
    model.updateWorldMatrix(true, true);

    const bounds = new Box3().setFromObject(model, true);
    const root = new Group();
    root.add(model, createFloor(bounds));

    const compileStart = performance.now();
    const compiledScene = sceneCompiler.compile(root, { dynamic: true });
    const compileMs = performance.now() - compileStart;
    const setSceneStart = performance.now();
    pathTracer.setScene(compiledScene);
    const setSceneMs = performance.now() - setSceneStart;

    if (current) {
        disposeCurrent();
    }
    current = { name, requested, root, model, mixer, clips, compiledScene };
    scene.add(root);
    frameCamera(bounds);
    refreshClipBinding();
    pane.refresh();
    resetUpdateStats();
    Object.assign(loadStats, { loading: false, loadMs, compileMs, setSceneMs });
    pathTracer.reset();
}

async function init() {
    renderer = new WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(1);
    renderer.autoClear = false;
    document.body.appendChild(renderer.domElement);
    pmremGenerator = new PMREMGenerator(renderer);

    scene = new Scene();
    camera = new PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.addEventListener('change', () => {
        pathTracer.reset();
    });

    pathTracer = new PathTracer(renderer, scene, camera);
    pathTracer.setRasterFallbackRenderer(({ renderer: rasterRenderer, scene: rasterScene, camera: rasterCamera }) => {
        rasterRenderer.setRenderTarget(null);
        rasterRenderer.clear();
        rasterRenderer.render(rasterScene, rasterCamera);
    });
    pathTracer.setBounce(params.bounceCount);
    applyRenderSize();
    applyOutputSettings();

    initPane();
    window.addEventListener('resize', applyRenderSize);
    window.addEventListener('beforeunload', () => {
        cancelAnimationFrame(animationFrame);
        pathTracer.dispose();
        current?.compiledScene.dispose();
        environmentTexture?.dispose();
        environmentTarget?.dispose();
        pmremGenerator.dispose();
    });

    await loadEnvironment();
    await loadModel();
    animationFrame = requestAnimationFrame(animate);
}

function toggleStatsPanel() {
    statsCollapsed = !statsCollapsed;
    statsTitle.textContent = `${statsCollapsed ? '▸' : '▾'} Path Tracing Animated`;
    statsBody.hidden = statsCollapsed;
    lastStatsRefresh = 0;
}

function togglePlayback() {
    params.play = !params.play;
    playButton.title = params.play ? playButtonTitles.playing : playButtonTitles.paused;
    pathTracer.reset();
}

function initPane() {
    pane = new Pane({ title: 'Path Tracing Animated' });

    statsTitle.addEventListener('click', toggleStatsPanel);
    pane.addButton({ title: 'Collapse / expand stats' }).on('click', toggleStatsPanel);

    const sceneFolder = pane.addFolder({ title: 'Scene' });
    sceneFolder
        .addBinding(params, 'model', { label: 'Model', options: modelOptions })
        .on('change', loadModel);
    sceneFolder
        .addBinding(params, 'environment', { label: 'HDR', options: hdrOptions })
        .on('change', loadEnvironment);

    animationFolder = pane.addFolder({ title: 'Animation' });
    playButton = animationFolder.addButton({ title: playButtonTitles.playing });
    playButton.on('click', togglePlayback);
    animationFolder.addBinding(params, 'speed', { label: 'Speed', min: 0.1, max: 2, step: 0.05 });

    const bvhFolder = pane.addFolder({ title: 'BVH' });
    bvhFolder
        .addBinding(params, 'update', { label: 'Update', options: updateOptions })
        .on('change', resetUpdateStats);
    bvhFolder
        .addBinding(params, 'rebuildThreshold', { label: 'Rebuild at SAH ×', min: 1, max: 4, step: 0.05 })
        .on('change', resetUpdateStats);

    const renderFolder = pane.addFolder({ title: 'Render' });
    renderFolder
        .addBinding(params, 'bounceCount', { label: 'Bounces', min: 1, max: 8, step: 1 })
        .on('change', () => {
            pathTracer.setBounce(params.bounceCount);
            pathTracer.reset();
        });
    renderFolder.addBinding(params, 'samplesPerFrame', { label: 'Samples / frame', min: 1, max: 8, step: 1 });
    renderFolder
        .addBinding(params, 'renderScale', { label: 'Render scale', min: 0.25, max: 1, step: 0.05 })
        .on('change', applyRenderSize);
    renderFolder
        .addBinding(params, 'toneMapping', { label: 'Tone Map', options: outputToneMappingOptions })
        .on('change', applyOutputSettings);
    renderFolder
        .addBinding(params, 'exposure', { label: 'Exposure', min: 0.1, max: 3, step: 0.05 })
        .on('change', applyOutputSettings);
}

function trackSampleRate(now) {
    const windowMs = now - sampleRate.windowStart;
    if (windowMs >= sampleRateWindowMs) {
        sampleRate.perSecond = (sampleRate.traced - sampleRate.windowTraced) * 1000 / windowMs;
        sampleRate.windowStart = now;
        sampleRate.windowTraced = sampleRate.traced;
    }
}

function formatCount(value) {
    return value.toLocaleString('en-US');
}

function formatMs(ms) {
    return `${ms.toFixed(1)} ms`;
}

function formatDataTexture(name, { textureWidth, textureHeight }) {
    const megabytes = textureWidth * textureHeight * bytesPerTexel / (1024 * 1024);
    return `${name} ${textureWidth}×${textureHeight} ${megabytes.toFixed(2)} MB`;
}

function takeFrameMeans() {
    const sums = frameWindow;
    if (sums.updates > 0) {
        updateMeans = {
            updates: sums.updates,
            collectMs: sums.collectMs / sums.updates,
            refitMs: sums.refitMs / sums.updates,
            encodeMs: sums.encodeMs / sums.updates,
            updateMs: sums.updateMs / sums.updates,
            rebuilds: sums.rebuilds,
            rebuildMs: sums.rebuilds > 0 ? sums.rebuildMs / sums.rebuilds : 0,
        };
    }
    if (sums.traces > 0) {
        traceMeanMs = sums.traceMs / sums.traces;
    }
    frameWindow = createFrameWindow();
}

function getRenderState() {
    if (loadStats.loading) {
        return `loading ${params.model}`;
    }
    return params.play ? `playing ×${params.speed.toFixed(2)}, raster view` : 'paused, path tracing';
}

function describeUpdates() {
    const rebuildRule = params.update === 'rebuild'
        ? 'every update'
        : `above SAH ×${params.rebuildThreshold.toFixed(2)}`;
    const lines = [];
    if (updateMeans) {
        lines.push(
            `update     ${formatMs(updateMeans.updateMs)} mean of ${updateMeans.updates} over ${statsRefreshIntervalMs} ms (CPU)`,
            `           collect ${formatMs(updateMeans.collectMs)} · refit ${formatMs(updateMeans.refitMs)} · encode ${formatMs(updateMeans.encodeMs)}`,
        );
    } else {
        lines.push('update     none since the last change');
    }
    const rebuildTime = updateMeans?.rebuilds > 0
        ? `${formatMs(updateMeans.rebuildMs)} mean of ${updateMeans.rebuilds}`
        : `last ${formatMs(updateTotals.lastRebuildMs)}`;
    lines.push(
        `rebuild    ${rebuildRule} · ${formatCount(updateTotals.rebuilds)} of ${formatCount(updateTotals.updates)} updates · ${rebuildTime}`,
    );
    return lines;
}

function refreshStatsPanel() {
    takeFrameMeans();
    const { traceRenderTarget } = pathTracer;
    const modelLabel = current && current.name !== current.requested
        ? `${current.requested} could not load. Showing ${current.name}.`
        : current?.name ?? params.model;
    const clip = current?.clips[params.clip];
    const lines = [
        `${modelLabel} · ${clip?.name || `Clip ${params.clip + 1}`} · ${params.environment}`,
        `state      ${getRenderState()}`,
        `samples    ${formatCount(pathTracer.samples)} in view · ${sampleRate.perSecond.toFixed(1)}/s`,
        `resolution ${traceRenderTarget.width}×${traceRenderTarget.height} · bounces ${params.bounceCount} · ${params.samplesPerFrame} samples/frame`,
        `trace call ${traceMeanMs === null ? '-' : formatMs(traceMeanMs)} (CPU, includes texture upload)`,
    ];

    if (current) {
        const { compiledScene } = current;
        const sceneStats = compiledScene.stats;
        const bvhStats = updateTotals.last ?? { ...sceneStats, sahRatio: 1 };
        const textureCounts = Object.entries(compiledScene.material.textures)
            .map(([type, textures]) => `${type} ${textures.length}`)
            .join(' · ');
        const { triangle, bvh, material } = compiledScene;

        lines.push(
            '',
            `meshes ${formatCount(sceneStats.meshCount)} · triangles ${formatCount(sceneStats.triangleCount)} · materials ${sceneStats.materialCount}`,
            `textures   ${textureCounts}`,
            '',
            `load       ${formatMs(loadStats.loadMs)}`,
            `compile    ${formatMs(loadStats.compileMs)} · setScene ${formatMs(loadStats.setSceneMs)}`,
            `           collect ${formatMs(sceneStats.collectMs)} · bvh build ${formatMs(sceneStats.bvhBuildMs)} · encode ${formatMs(sceneStats.encodeMs)}`,
            '',
            ...describeUpdates(),
            `bvh        nodes ${formatCount(bvhStats.nodeCount)} · leaves ${formatCount(bvhStats.leafCount)} · depth ${bvhStats.maxDepth} · max leaf ${bvhStats.maxLeafSize} tris`,
            `           SAH cost ${bvhStats.sahCost.toFixed(2)} · ×${bvhStats.sahRatio.toFixed(2)} of last build`,
            '',
            `gpu data   ${formatDataTexture('triangle', triangle)}`,
            `           ${formatDataTexture('bvh', bvh)} (sized for rebuilds)`,
            `           ${formatDataTexture('material', material)}`,
        );
    }

    statsBody.textContent = lines.join('\n');
}

function animate(timestamp) {
    animationFrame = requestAnimationFrame(animate);
    timer.update(timestamp);
    const delta = timer.getDelta();
    controls.update();

    if (!loadStats.loading) {
        if (params.play) {
            stepAnimation(delta * params.speed);
            pathTracer.renderRasterFallback();
        } else {
            const traceStart = performance.now();
            pathTracer.update(params.samplesPerFrame);
            frameWindow.traces++;
            frameWindow.traceMs += performance.now() - traceStart;
            sampleRate.traced += params.samplesPerFrame;
        }
    }

    trackSampleRate(timestamp);
    if (!statsCollapsed && timestamp - lastStatsRefresh >= statsRefreshIntervalMs) {
        lastStatsRefresh = timestamp;
        refreshStatsPanel();
    }
}
