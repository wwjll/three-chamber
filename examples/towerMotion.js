import * as TWEEN from '@tweenjs/tween.js';
import {
    Box3, BoxGeometry, Color, DirectionalLight, EdgesGeometry, Fog, GridHelper, Group, HemisphereLight,
    LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3,
    WebGLRenderer
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Pane } from 'tweakpane';

import { getRenderLoopController } from '/extend/tools/Tool.js';

const renderLoop = getRenderLoopController();

const BG_COLOR = 0x242a2e;
const ACCENT = new Color(0x5cc8ff);
const EDGE_REST = new Color(0x1c2226);
const EDGE_GHOST = new Color(0xb4c2cc);
const EDGE_REST_OPACITY = 0.35;
const FRAME_RATE = 30;
const FRAME_DURATION = 1 / FRAME_RATE;

const LEVELS = [-1, 0, 1, 2, 3, 4];
const FLOOR_WIDTH = 1300;
const FLOOR_DEPTH = 1800;
const STORY_HEIGHT = 300;
const ENTRY_HEIGHT = 150;
const SLAB_THICKNESS = 32;
const COLUMN_X = [-580, 0, 580];
const COLUMN_Z = [-820, -280, 280, 820];
const EASING_NAMES = Object.keys(TWEEN.Easing).filter((name) => name !== 'generatePow');
const FLOOR_COLORS = ['#f2a65a', '#e9d66b', '#8bd17c', '#5cc8ff', '#b39dff', '#ff8fb1'];
const PLOT_WIDTH = 360;
const PLOT_HEIGHT = 140;

const params = {
    level: LEVELS.at(-1),
    distance: 1000,
    duration: 1.0,
    stagger: 0.08,
    easingName: 'Back',
    easingType: 'Out',
    ghostOpacity: 0.15,
    renderOnIdle: false
};

const statsTitle = document.querySelector('#stats-title');
const statsBody = document.querySelector('#stats-body');
const statsText = document.querySelector('#stats-text');
const plot = document.querySelector('#stats-plot');
const plotContext = plot.getContext('2d');
let statsCollapsed = false;
let frameMs = 0;

let camera, scene, renderer, levelSlider;
let animating = false;
let meshCount = 0;
// Motion time in seconds. It only advances on rendered frames, which is all the motion needs.
let clock = 0;
let selectionClock = 0;

// Each floor eases its lift (0 resting, 1 raised) from where it is toward its own target,
// so a new level can be picked at any time, even mid-animation.
const floors = [];

init();

function init() {
    plot.width = PLOT_WIDTH * window.devicePixelRatio;
    plot.height = PLOT_HEIGHT * window.devicePixelRatio;
    plotContext.scale(window.devicePixelRatio, window.devicePixelRatio);

    renderer = new WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);

    document.body.appendChild(renderer.domElement);
    scene = new Scene();
    scene.background = new Color(BG_COLOR);
    scene.fog = new Fog(BG_COLOR, 5000, 10000);
    const tower = createTower();
    scene.add(tower, new GridHelper(8000, 32, 0x4a545b, 0x343c42), new HemisphereLight(0xebf0ff, 0x9c8b7b, 1.9));
    const keyLight = new DirectionalLight(0xffefe1, 2.2);
    keyLight.position.set(1800, 2700, 1400);
    scene.add(keyLight);

    camera = new PerspectiveCamera(70, window.innerWidth / window.innerHeight, 1, 10000);
    scene.add(camera);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.addEventListener('change', () => {
        renderLoop.requestRender();
    });

    renderLoop.configure({
        fps: FRAME_RATE,
        render: renderFrame
    });
    renderLoop.setRenderOnIdle(params.renderOnIdle);

    const bounds = new Box3().setFromObject(tower);
    const size = bounds.getSize(new Vector3());
    bounds.getCenter(controls.target);
    // Leave headroom for the upper floors at the default lift distance.
    controls.target.y += params.distance * 0.15;
    const cameraOffset = new Vector3(1.2 * size.x, size.y, 1.2 * size.z).multiplyScalar(1.12);
    camera.position.copy(controls.target).add(cameraOffset);
    controls.update();
    initGUI();

    statsTitle.addEventListener('click', toggleStatsPanel);
    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderLoop.requestRender();
    });

    renderLoop.requestRender();
}

function createTower() {
    const tower = new Group();
    const box = new BoxGeometry(1, 1, 1);
    const edges = new EdgesGeometry(box);

    for (const level of LEVELS) {
        const group = new Group();
        group.name = `Floor.${level}`;
        group.position.y = level === -1 ? 0 : ENTRY_HEIGHT + level * STORY_HEIGHT;
        tower.add(group);

        // Each floor owns its materials so it can ghost and highlight on its own. They stay
        // transparent throughout because toggling the flag would need a shader rebuild.
        const concrete = new MeshStandardMaterial({ color: 0xdce4ec, roughness: 0.85, transparent: true });
        const frame = new MeshStandardMaterial({ color: 0x9cabb8, roughness: 0.8, transparent: true });
        const footing = new MeshStandardMaterial({ color: 0xc9843d, roughness: 0.85, transparent: true });
        const edgeMaterial = new LineBasicMaterial({ color: EDGE_REST, transparent: true, opacity: EDGE_REST_OPACITY });
        floors.push({
            level,
            group,
            originY: group.position.y,
            surfaces: [concrete, frame, footing],
            edges: edgeMaterial,
            lift: 0,
            from: 0,
            to: 0,
            start: 0,
            moving: false
        });

        const addBox = (material, width, height, depth, x, y, z) => {
            const part = new Mesh(box, material);
            part.scale.set(width, height, depth);
            part.position.set(x, y, z);
            part.add(new LineSegments(edges, edgeMaterial));
            group.add(part);
            meshCount++;
        };

        if (level === -1) {
            for (const x of COLUMN_X) {
                for (const z of COLUMN_Z) {
                    addBox(footing, 150, 32, 150, x, 16, z);
                    addBox(frame, 52, ENTRY_HEIGHT - 32, 52, x, (ENTRY_HEIGHT + 32) / 2, z);
                }
                addBox(frame, 48, 30, 2 * COLUMN_Z.at(-1), x, 62, 0);
            }
            for (const z of COLUMN_Z) {
                addBox(frame, 2 * COLUMN_X.at(-1), 30, 48, 0, 62, z);
            }
            continue;
        }

        const roof = level === LEVELS.at(-1);
        const shaftWidth = 280;
        const shaftDepth = 440;
        const wingWidth = (FLOOR_WIDTH - shaftWidth) / 2;
        const landingDepth = (FLOOR_DEPTH - shaftDepth) / 2;
        const slabCenter = SLAB_THICKNESS / 2;
        if (roof) {
            addBox(concrete, FLOOR_WIDTH, SLAB_THICKNESS, FLOOR_DEPTH, 0, slabCenter, 0);
            addBox(frame, 340, 84, 500, 0, SLAB_THICKNESS + 42, 0);
        } else {
            // Leave the stairwell open through the occupied floors.
            for (const side of [-1, 1]) {
                addBox(concrete, wingWidth, SLAB_THICKNESS, FLOOR_DEPTH, side * (shaftWidth + wingWidth) / 2, slabCenter, 0);
                addBox(concrete, shaftWidth, SLAB_THICKNESS, landingDepth, 0, slabCenter, side * (shaftDepth + landingDepth) / 2);
            }

            const columnHeight = STORY_HEIGHT - SLAB_THICKNESS;
            for (const x of COLUMN_X) {
                for (const z of COLUMN_Z) {
                    addBox(frame, 48, columnHeight, 48, x, SLAB_THICKNESS + columnHeight / 2, z);
                }
            }
        }

        for (const side of [-1, 1]) {
            addBox(frame, 55, 42, FLOOR_DEPTH, side * COLUMN_X.at(-1), -6, 0);
            addBox(frame, FLOOR_WIDTH, 42, 55, 0, -6, side * COLUMN_Z.at(-1));
        }
    }

    return tower;
}

// Floors above the chosen level rise and the others land. Rising floors leave from the top
// down and landing floors settle from the bottom up, one stagger apart.
function selectLevel(level) {
    params.level = level;
    const selected = LEVELS.indexOf(level);
    const rising = [];
    const landing = [];
    floors.forEach((floor, index) => {
        const to = index > selected ? 1 : 0;
        if (to === floor.to) {
            return;
        }
        floor.from = floor.lift;
        floor.to = to;
        floor.moving = true;
        (to === 1 ? rising : landing).push(floor);
    });
    if (rising.length + landing.length === 0) {
        return;
    }
    rising.reverse().forEach((floor, order) => {
        floor.start = clock + order * params.stagger;
    });
    landing.forEach((floor, order) => {
        floor.start = clock + order * params.stagger;
    });
    selectionClock = clock;
    animating = true;
    renderLoop.setContinuous(true);
}

function stepLevel(step) {
    const index = Math.min(LEVELS.length - 1, Math.max(0, LEVELS.indexOf(params.level) + step));
    selectLevel(LEVELS[index]);
    levelSlider.refresh();
}

function reset() {
    for (const floor of floors) {
        Object.assign(floor, { lift: 0, from: 0, to: 0, moving: false });
    }
    params.level = LEVELS.at(-1);
    levelSlider.refresh();
    animating = false;
    renderLoop.setContinuous(false);
}

function getLiftAt(floor, time) {
    const progress = Math.min(1, Math.max(0, (time - floor.start) / params.duration));
    const eased = progress === 1 ? 1 : TWEEN.Easing[params.easingName][params.easingType](progress);
    // Clamp at zero so overshooting easings never sink a floor into the one below.
    return Math.max(0, floor.from + (floor.to - floor.from) * eased);
}

function updateFloors(delta) {
    clock += delta;
    for (const floor of floors) {
        if (!floor.moving) {
            continue;
        }
        floor.lift = getLiftAt(floor, clock);
        floor.moving = clock < floor.start + params.duration;
    }
    for (const floor of floors) {
        floor.group.position.y = floor.originY + params.distance * floor.lift;
    }
}

// Lifted floors fade to ghosts, and the floor left uncovered below them lights up.
function updateFloorStyles() {
    floors.forEach((floor, index) => {
        const lift = Math.min(1, floor.lift);
        const above = floors[index + 1];
        const focus = above ? Math.min(1, above.lift) * (1 - lift) : 0;
        const opacity = 1 - lift * (1 - params.ghostOpacity);

        for (const material of floor.surfaces) {
            material.opacity = opacity;
            material.depthWrite = opacity === 1;
            material.emissive.copy(ACCENT).multiplyScalar(0.3 * focus);
        }

        floor.edges.color.copy(EDGE_REST).lerp(EDGE_GHOST, lift).lerp(ACCENT, focus);
        floor.edges.opacity = EDGE_REST_OPACITY + (1 - EDGE_REST_OPACITY) * Math.max(0.5 * lift, focus);
    });
}

function initGUI() {
    const pane = new Pane({ title: 'Tower Motion' });
    pane.addButton({ title: 'Collapse / expand stats' }).on('click', toggleStatsPanel);
    pane.addButton({ title: 'Reset' }).on('click', reset);

    const floorFolder = pane.addFolder({ title: 'Floors' });
    levelSlider = floorFolder.addBinding(params, 'level', {
        label: 'Level',
        min: LEVELS[0],
        max: LEVELS.at(-1),
        step: 1
    });
    levelSlider.on('change', ({ value }) => {
        selectLevel(value);
    });
    floorFolder.addButton({ title: 'Level up' }).on('click', () => {
        stepLevel(1);
    });
    floorFolder.addButton({ title: 'Level down' }).on('click', () => {
        stepLevel(-1);
    });

    const motionFolder = pane.addFolder({ title: 'Motion' });
    motionFolder.addBinding(params, 'distance', { min: 100, max: 3000, step: 10, label: 'Distance' }).on('change', () => {
        renderLoop.requestRender();
    });
    motionFolder.addBinding(params, 'duration', { min: 0.1, max: 10, step: 0.05, label: 'Duration (s)' }).on('change', () => {
        renderLoop.requestRender();
    });
    motionFolder.addBinding(params, 'stagger', { min: 0, max: 0.5, step: 0.01, label: 'Stagger (s)' }).on('change', () => {
        renderLoop.requestRender();
    });
    motionFolder.addBinding(params, 'easingName', { label: 'Easing', options: Object.fromEntries(EASING_NAMES.map((name) => [name, name])) }).on('change', () => {
        renderLoop.requestRender();
    });
    motionFolder.addBinding(params, 'easingType', { label: 'Type', options: { In: 'In', InOut: 'InOut', Out: 'Out' } }).on('change', () => {
        renderLoop.requestRender();
    });

    const renderFolder = pane.addFolder({ title: 'Render' });
    renderFolder.addBinding(params, 'ghostOpacity', { min: 0, max: 1, step: 0.01, label: 'Ghost opacity' }).on('change', () => {
        renderLoop.requestRender();
    });
    renderFolder.addBinding(params, 'renderOnIdle', { label: 'Render On Idle' }).on('change', (ev) => {
        renderLoop.setRenderOnIdle(ev.value);
    });
}

function renderFrame(deltaSec = FRAME_DURATION) {
    const start = performance.now();
    updateFloors(Math.min(deltaSec, FRAME_DURATION));
    if (animating && floors.every((floor) => !floor.moving)) {
        animating = false;
        renderLoop.setContinuous(false);
    }

    updateFloorStyles();
    renderer.render(scene, camera);
    frameMs = performance.now() - start;

    if (!statsCollapsed) {
        updateStats();
    }
}

function updateStats() {
    const moving = floors.filter((floor) => floor.moving);
    const rising = moving.filter((floor) => floor.to === 1).length;
    const lifted = floors.filter((floor) => floor.to === 1).length;
    const loop = params.renderOnIdle ? 'every frame' : animating ? 'continuous while moving' : 'on demand';
    const { calls, triangles, lines } = renderer.info.render;
    // Plot the floors that were still moving at, or were sent off by, the latest pick.
    const plotted = floors.filter((floor) => floor.from !== floor.to && floor.start + params.duration > selectionClock);
    const end = Math.max(selectionClock, ...plotted.map((floor) => floor.start + params.duration));
    const timing = plotted.length > 0
        ? `${(Math.min(clock, end) - selectionClock).toFixed(2)} s of ${(end - selectionClock).toFixed(2)} s since the last pick · ${plotted.length} floors`
        : 'no motion yet';
    const rows = [
        `state      ${moving.length > 0 ? `rising ${rising} · landing ${moving.length - rising}` : 'idle'}`,
        `level      ${params.level} · ${lifted} of ${floors.length} floors lifted`,
        `motion     ${params.easingName} ${params.easingType} · ${params.duration.toFixed(2)} s each · ${params.stagger.toFixed(2)} s stagger`,
        `timing     ${timing}`,
        `lift       ${floors.map((floor) => `${floor.level} ${floor.lift.toFixed(2)}`).join(' · ')} (× ${params.distance})`,
        `scene      ${floors.length} floors · ${meshCount} boxes · ${meshCount} edge outlines`,
        `draw       ${calls} calls · ${triangles.toLocaleString()} triangles · ${lines.toLocaleString()} lines`,
        `render     ${loop} · ${FRAME_RATE} fps cap · ${frameMs.toFixed(1)} ms last frame`
    ];
    statsText.textContent = rows.join('\n');
    drawPlot(plotted, selectionClock, end);
}

// Lift over time for each plotted floor on one time axis, so the stagger shows as offset curves.
function drawPlot(plotted, t0, t1) {
    const left = 28;
    const right = PLOT_WIDTH - 8;
    const top = 20;
    const bottom = PLOT_HEIGHT - 16;
    plotContext.clearRect(0, 0, PLOT_WIDTH, PLOT_HEIGHT);
    plotContext.font = '10px ui-monospace, Consolas, monospace';
    plotContext.fillStyle = '#7d8790';
    if (plotted.length === 0) {
        plotContext.textAlign = 'left';
        plotContext.fillText('Pick a level to plot its motion.', left, PLOT_HEIGHT / 2);
        return;
    }

    const samples = 96;
    const curves = plotted.map((floor) => {
        return Array.from({ length: samples + 1 }, (_, i) => getLiftAt(floor, t0 + (t1 - t0) * i / samples));
    });
    const maxLift = Math.max(1, ...curves.flat());
    const toX = (time) => left + (right - left) * (time - t0) / (t1 - t0);
    const toY = (lift) => bottom - (bottom - top) * lift / maxLift;

    plotContext.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    plotContext.lineWidth = 1;
    plotContext.setLineDash([3, 3]);
    for (const lift of [0, 1]) {
        plotContext.beginPath();
        plotContext.moveTo(left, toY(lift));
        plotContext.lineTo(right, toY(lift));
        plotContext.stroke();
    }
    plotContext.setLineDash([]);
    plotContext.textAlign = 'right';
    plotContext.fillText('0', left - 6, toY(0) + 3);
    plotContext.fillText('1', left - 6, toY(1) + 3);
    plotContext.fillText(`${(t1 - t0).toFixed(2)} s`, right, PLOT_HEIGHT - 3);
    plotContext.textAlign = 'left';
    plotContext.fillText('0 s', left, PLOT_HEIGHT - 3);

    const now = Math.min(clock, t1);
    plotContext.strokeStyle = 'rgba(142, 215, 255, 0.5)';
    plotContext.beginPath();
    plotContext.moveTo(toX(now), top - 4);
    plotContext.lineTo(toX(now), bottom);
    plotContext.stroke();

    plotted.forEach((floor, index) => {
        const color = FLOOR_COLORS[floors.indexOf(floor)];
        plotContext.strokeStyle = color;
        plotContext.fillStyle = color;
        plotContext.lineWidth = 1.5;
        plotContext.beginPath();
        curves[index].forEach((lift, i) => {
            plotContext.lineTo(left + (right - left) * i / samples, toY(lift));
        });
        plotContext.stroke();
        plotContext.beginPath();
        plotContext.arc(toX(now), toY(floor.lift), 3, 0, Math.PI * 2);
        plotContext.fill();
        plotContext.fillText(`■ ${floor.level} ${floor.to === 1 ? '↑' : '↓'}`, left + index * 50, 10);
    });
}

function toggleStatsPanel() {
    statsCollapsed = !statsCollapsed;
    statsBody.hidden = statsCollapsed;
    statsTitle.textContent = `${statsCollapsed ? '▸' : '▾'} Tower Motion`;
    if (!statsCollapsed) {
        updateStats();
    }
}
