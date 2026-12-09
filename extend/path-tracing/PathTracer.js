import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, Color, DataArrayTexture, FloatType, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter, NoColorSpace, OrthographicCamera, PlaneGeometry, Points, RGBAFormat, RepeatWrapping, Scene, SRGBColorSpace, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { CausticAccumulateMaterial, PhotonSplatMaterial } from './materials/CausticMaterial.js'
import { OutputMaterial } from './materials/OutputMaterial.js'
import { createPathTracingFragmentShader, PathTracingMaterial } from './materials/PathTracingMaterial.js'
import { pickSceneUniforms } from './materials/SceneUniforms.js'
import { createSceneShader, SceneShader } from './shaders/scene.glsl.js'
import { getCameraPixelArea } from './Caustics.js'
import { createSdfUniforms, validateSdf, writeSdfMaterial } from './Sdf.js'
import { getTileRect } from './Tiles.js'

import {
    texelsPerTriangle,
    texelsPerBVHNode,
    texelsPerMaterial,
    texelsPerLight,
    maxPathBounces,
    maxTransparentSteps,
} from './Constants.js'


// Each step traces one tile. Every tile of a pass reads the same completed
// accumulation from `outRenderTarget` and writes `traceRenderTarget`, so a
// sample only counts once its last tile is done and the targets swap. The
// optional caustic pass then traces one batch of photons per sample.
function* renderTask() {
    while (true) {
        const { camera, pathTracingMaterial, traceRenderTarget } = this;
        const tileRect = getTileRect(
            this.tileIndex,
            this.tilesX,
            this.tilesY,
            traceRenderTarget.width,
            traceRenderTarget.height
        );

        camera.updateMatrixWorld();
        camera.updateProjectionMatrix();
        pathTracingMaterial.samples = this.samples;
        camera.getWorldPosition(this.cameraOrigin);
        pathTracingMaterial.cameraOrigin = this.cameraOrigin;
        if (this.sdf) {
            // The hit tolerance follows the camera pixel footprint; P[1][1]
            // is zoom / tan(fov / 2).
            this.sdfUniforms.sdfCameraPosition.value.copy(this.cameraOrigin);
            this.sdfUniforms.sdfPixelAngle.value = 2 / camera.projectionMatrix.elements[5] / traceRenderTarget.height;
        }
        pathTracingMaterial.matrixWorld = camera.matrixWorld;
        pathTracingMaterial.projectionMatrixInverse = camera.projectionMatrixInverse;
        pathTracingMaterial.outTexture = this.outRenderTarget.texture;

        pathTracingMaterial.diagnosticOutput = 0;
        this._renderTile(traceRenderTarget, tileRect);

        if (this.diagnosticMode !== 0) {
            pathTracingMaterial.diagnosticOutput = 1;
            this._renderTile(this.diagnosticSummaryRenderTarget, tileRect);

            pathTracingMaterial.diagnosticOutput = 2;
            this._renderTile(this.diagnosticMetricsRenderTarget, tileRect);

            pathTracingMaterial.diagnosticOutput = 0;
        }

        this.tileIndex++;
        if (this.tileIndex === this.tileCount) {
            [this.traceRenderTarget, this.outRenderTarget] = [this.outRenderTarget, this.traceRenderTarget];
            this.samples++;
            this.tileIndex = 0;
            if (this._isCausticPassActive()) {
                this._renderCausticPass();
            }
        }
        yield;
    }

}

function createFloatTarget(type = FloatType) {
    return new WebGLRenderTarget(1, 1, {
        format: RGBAFormat,
        type,
        magFilter: NearestFilter,
        minFilter: NearestFilter,
        depthBuffer: false,
    });
}

function createFallbackLayer(rgba) {
    return new Uint8Array(rgba);
}

function getTextureImageSize(texture) {
    const image = texture?.image;
    if (!image) {
        return null;
    }

    if (Number.isFinite(image.width) && Number.isFinite(image.height)) {
        return { width: image.width, height: image.height };
    }

    return null;
}

function extractTextureLayer(texture, width, height) {
    const image = texture?.image;
    if (!image) {
        return null;
    }

    try {
        const canvas = typeof OffscreenCanvas !== 'undefined'
            ? new OffscreenCanvas(width, height)
            : document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.clearRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);

        const { data } = context.getImageData(0, 0, width, height);
        return new Uint8Array(data.buffer.slice(0));
    } catch (error) {
        console.warn('[PathTracing] Failed to extract texture layer.', texture, error);
        return null;
    }
}

function buildTextureArray(textures, colorSpace, fallbackRgba) {
    const validTextures = (textures || []).filter(Boolean);
    const layers = validTextures.length;

    if (layers === 0) {
        const texture = new DataArrayTexture(createFallbackLayer(fallbackRgba), 1, 1, 1);
        texture.format = RGBAFormat;
        texture.type = UnsignedByteType;
        texture.minFilter = LinearFilter;
        texture.magFilter = LinearFilter;
        texture.wrapS = ClampToEdgeWrapping;
        texture.wrapT = ClampToEdgeWrapping;
        texture.generateMipmaps = false;
        texture.colorSpace = colorSpace;
        texture.needsUpdate = true;
        return texture;
    }

    let width = 1;
    let height = 1;
    validTextures.forEach((texture) => {
        const size = getTextureImageSize(texture);
        if (!size) {
            return;
        }
        width = Math.max(width, size.width);
        height = Math.max(height, size.height);
    });

    const layerSize = width * height * 4;
    const data = new Uint8Array(layerSize * layers);

    validTextures.forEach((texture, layerIndex) => {
        const layerData = extractTextureLayer(texture, width, height);
        if (!layerData) {
            return;
        }
        data.set(layerData, layerIndex * layerSize);
    });

    const texture = new DataArrayTexture(data, width, height, layers);
    texture.format = RGBAFormat;
    texture.type = UnsignedByteType;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.generateMipmaps = true;
    texture.colorSpace = colorSpace;
    texture.needsUpdate = true;
    return texture;
}

class PathTracer {

    constructor(renderer, scene, camera) {

        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        this.task = null;
        this.samples = 0;
        this.ready = false;
        this.disposed = false;
        this.cameraOrigin = new Vector3();
        this.drawingBufferSize = new Vector2();
        this.displayWidth = 0;
        this.displayHeight = 0;
        this.pixelRatio = 0;
        this.rasterFallbackRenderer = null;
        this.diagnosticMode = 0;
        this.tilesX = 1;
        this.tilesY = 1;
        this.tileIndex = 0;
        this.compiledScene = null;
        this.lightsEnabled = true;
        this.caustic = null;
        this.sdf = null;
        this.sdfUniforms = createSdfUniforms();
        this.sceneShader = SceneShader;
        this.init();
    }

    init() {

        this.outRenderTarget = new WebGLRenderTarget(1, 1, {
            format: RGBAFormat,
            type: FloatType,
            magFilter: NearestFilter,
            minFilter: NearestFilter
        });

        this.traceRenderTarget = new WebGLRenderTarget(1, 1, {
            format: RGBAFormat,
            type: FloatType,
            magFilter: NearestFilter,
            minFilter: NearestFilter
        });

        this.diagnosticSummaryRenderTarget = new WebGLRenderTarget(1, 1, {
            format: RGBAFormat,
            type: FloatType,
            magFilter: NearestFilter,
            minFilter: NearestFilter
        });

        this.diagnosticMetricsRenderTarget = new WebGLRenderTarget(1, 1, {
            format: RGBAFormat,
            type: FloatType,
            magFilter: NearestFilter,
            minFilter: NearestFilter
        });

        this.pathTracingQuad = new Mesh(
            new PlaneGeometry(2, 2),
            new PathTracingMaterial()
        );
        this.pathTracingQuad.frustumCulled = false;
        this.traceScene = new Scene();
        this.traceCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
        this.outputQuad = new FullScreenQuad(new OutputMaterial());

        this.traceScene.add(this.pathTracingQuad);

        this.pathTracingMaterial = this.pathTracingQuad.material;
        this.outputMaterial = this.outputQuad.material;
        this.outputMaterial.diagnosticSummaryTexture = this.diagnosticSummaryRenderTarget.texture;
        this.outputMaterial.diagnosticMetricsTexture = this.diagnosticMetricsRenderTarget.texture;

        this._setConstants();
        this._setRenderTexture();
        this._setSceneTextureArrays();
    }

    _setConstants() {
        this.pathTracingMaterial.texelsPerTriangle = texelsPerTriangle;
        this.pathTracingMaterial.texelsPerBVHNode = texelsPerBVHNode;
        this.pathTracingMaterial.texelsPerMaterial = texelsPerMaterial;
        this.pathTracingMaterial.texelsPerLight = texelsPerLight;
    }

    _setRenderTexture() {
        this.pathTracingMaterial.outTexture = this.outRenderTarget.texture;
        this.outputMaterial.renderTexture = this.traceRenderTarget.texture;
    }

    _setSceneTextureArrays() {
        this.sceneTextureArrays = {
            albedo: null,
            normal: null,
            metallicRoughness: null,
            emissive: null,
        };
    }

    _disposeSceneTextureArrays() {
        Object.values(this.sceneTextureArrays).forEach((texture) => {
            if (texture) {
                texture.dispose();
            }
        });

        this._setSceneTextureArrays();
        this.pathTracingMaterial.sceneAlbedoTextureArray = null;
        this.pathTracingMaterial.sceneNormalTextureArray = null;
        this.pathTracingMaterial.sceneMetallicRoughnessTextureArray = null;
        this.pathTracingMaterial.sceneEmissiveTextureArray = null;
    }

    _assignSceneTextureArray(key, textures, colorSpace, fallbackRgba) {
        const textureArray = buildTextureArray(textures, colorSpace, fallbackRgba);
        this.sceneTextureArrays[key] = textureArray;
        return textureArray;
    }

    _setSceneMaterialTextureArrays(textures) {
        this._disposeSceneTextureArrays();

        this.pathTracingMaterial.sceneAlbedoTextureArray = this._assignSceneTextureArray(
            'albedo',
            textures?.albedo,
            SRGBColorSpace,
            [255, 255, 255, 255]
        );
        this.pathTracingMaterial.sceneNormalTextureArray = this._assignSceneTextureArray(
            'normal',
            textures?.normal,
            NoColorSpace,
            [128, 128, 255, 255]
        );
        this.pathTracingMaterial.sceneMetallicRoughnessTextureArray = this._assignSceneTextureArray(
            'metallicRoughness',
            textures?.metallicRoughness,
            NoColorSpace,
            [255, 255, 255, 255]
        );
        this.pathTracingMaterial.sceneEmissiveTextureArray = this._assignSceneTextureArray(
            'emissive',
            textures?.emissive,
            SRGBColorSpace,
            [255, 255, 255, 255]
        );
    }

    _supportsTextureArrays() {
        return this.renderer.capabilities.isWebGL2;
    }

    setBounce(maxBounce) {
        const bounceCount = Math.max(1, Math.min(maxBounce, maxPathBounces));
        this.pathTracingMaterial.maxBounce = bounceCount;
        this.outputMaterial.diagnosticMaxBounce = bounceCount;
    }

    setTransparentSteps(stepCount) {
        this.pathTracingMaterial.maxTransparentSteps = Math.max(1, Math.min(stepCount, maxTransparentSteps));
    }

    // Hides or shows the compiled scene's lights without a new compile. The
    // light texture keeps its entries; the tracer just samples none of them.
    setLightsEnabled(enabled) {
        this.lightsEnabled = enabled;
        this.pathTracingMaterial.lightCount = enabled ? this.compiledScene?.light.count ?? 0 : 0;
        this._updateCausticUniform();
    }

    get tileCount() {
        return this.tilesX * this.tilesY;
    }

    // Splits each sample into a tilesX × tilesY grid and traces one tile per
    // update, which bounds the GPU time of a single frame. The pass in progress
    // restarts so every tile of a sample shares one grid.
    setTiles(tilesX, tilesY = tilesX) {
        this.tilesX = Math.max(1, Math.floor(tilesX));
        this.tilesY = Math.max(1, Math.floor(tilesY));
        this.tileIndex = 0;
    }

    setHdrTexture(texture) {
        texture.minFilter = LinearFilter;
        texture.magFilter = LinearFilter;
        texture.generateMipmaps = false;
        this.pathTracingMaterial.hdrTexture = texture;
    }

    setDebugMode(mode) {
        this.pathTracingMaterial.debugMode = mode;
    }

    setDiagnosticMode(mode) {
        this.diagnosticMode = mode;
        this.outputMaterial.diagnosticMode = mode;
    }

    setDiagnosticExtremeThreshold(threshold) {
        this.pathTracingMaterial.diagnosticExtremeThreshold = threshold;
    }

    readDiagnosticPixel(x, y) {
        const width = this.diagnosticSummaryRenderTarget.width;
        const height = this.diagnosticSummaryRenderTarget.height;
        const pixelX = Math.max(0, Math.min(Math.floor(x), width - 1));
        const pixelY = Math.max(0, Math.min(Math.floor(y), height - 1));
        const summary = new Float32Array(4);
        const metrics = new Float32Array(4);

        this.renderer.readRenderTargetPixels(
            this.diagnosticSummaryRenderTarget,
            pixelX,
            pixelY,
            1,
            1,
            summary
        );
        this.renderer.readRenderTargetPixels(
            this.diagnosticMetricsRenderTarget,
            pixelX,
            pixelY,
            1,
            1,
            metrics
        );

        return {
            pixel: { x: pixelX, y: pixelY },
            pathLength: Math.round(summary[0]),
            terminationReason: Math.round(summary[1]),
            bsdfEventFlags: Math.round(summary[2]),
            firstFailureBounce: Math.round(summary[3]),
            samplePdf: metrics[0],
            maxThroughput: metrics[1],
            maxContribution: metrics[2],
            failureFlags: Math.round(metrics[3]),
        };
    }

    setMaterialPreset(preset) {
        this.pathTracingMaterial.materialPreset = preset;
    }

    setOutputToneMapping(mode) {
        this.outputMaterial.toneMappingMode = mode;
    }

    setOutputExposure(exposure) {
        this.outputMaterial.exposure = exposure;
    }

    setScene(compiledScene) {
        if (!compiledScene || compiledScene.disposed) {
            throw new Error('[PathTracing] setScene requires a live CompiledScene.');
        }

        this.setDataTexture(
            compiledScene.triangle,
            compiledScene.bvh,
            compiledScene.material
        );

        const { light } = compiledScene;
        this.pathTracingMaterial.lightDataTexture = light.dataTexture;
        this.pathTracingMaterial.lightDataTextureSize = { x: light.textureWidth, y: light.textureHeight };
        this.compiledScene = compiledScene;
        this.setLightsEnabled(this.lightsEnabled);
    }

    // Adds a signed distance surface to the traced scene, or removes it with
    // null. glsl defines sdfMap and sdfAlbedo (see shaders/sdf.glsl.js);
    // uniforms are the uniform objects it declares, which the caller keeps
    // and writes. Recompiles the tracer and resets the accumulation. The
    // surface is opaque: it reflects and scatters but never transmits.
    setSdf(sdf) {
        const { uniforms } = this.pathTracingMaterial;
        this.sdf?.uniformNames.forEach((name) => delete uniforms[name]);
        this.sdf = null;
        if (sdf) {
            validateSdf(sdf.glsl);
            const sdfUniforms = { ...this.sdfUniforms, ...sdf.uniforms };
            Object.assign(uniforms, sdfUniforms);
            this.sdf = { uniformNames: Object.keys(sdfUniforms) };
        }

        this.sceneShader = createSceneShader({ sdfGlsl: sdf?.glsl ?? null });
        this.pathTracingMaterial.fragmentShader = createPathTracingFragmentShader(this.sceneShader);
        this.pathTracingMaterial.needsUpdate = true;
        if (this.caustic) {
            this.setCausticPass(true, this.caustic.photonGridSize);
        } else {
            this.reset();
        }
    }

    // A sphere that contains the whole SDF surface; rays only march inside
    // it, so a tight bound saves most of the steps.
    setSdfBounds(center, radius) {
        this.sdfUniforms.sdfBoundsCenter.value.copy(center);
        this.sdfUniforms.sdfBoundsRadius.value = radius;
    }

    // Takes color, roughness, metalness, and emissive from a three.js
    // standard material, as the scene encoder does for triangles.
    setSdfMaterial(material) {
        writeSdfMaterial(this.sdfUniforms, material);
    }

    setSdfMarch({ minHit, maxSteps, stepFactor }) {
        const { sdfMinHit, sdfMaxSteps, sdfStepFactor } = this.sdfUniforms;
        sdfMinHit.value = minHit ?? sdfMinHit.value;
        sdfMaxSteps.value = maxSteps ?? sdfMaxSteps.value;
        sdfStepFactor.value = stepFactor ?? sdfStepFactor.value;
    }

    setDataTexture(triangle, bvh, material) {
        const { maxTextureSize } = this.renderer.capabilities;
        Object.entries({ triangle, bvh, material }).forEach(([name, buffer]) => {
            if (buffer.textureHeight > maxTextureSize) {
                throw new Error(`[PathTracing] The ${name} texture needs ${buffer.textureHeight} rows, but this GPU allows ${maxTextureSize}.`);
            }
        });

        const pathTracingMaterial = this.pathTracingMaterial;
        pathTracingMaterial.triangleDataTexture = triangle.dataTexture;
        pathTracingMaterial.triangleDataTextureSize = {
            x: triangle.textureWidth,
            y: triangle.textureHeight
        };

        pathTracingMaterial.bvhNodeDataTexture = bvh.dataTexture;
        pathTracingMaterial.bvhNodeDataTextureSize = {
            x: bvh.textureWidth,
            y: bvh.textureHeight
        };

        pathTracingMaterial.materialDataTexture = material.dataTexture;
        pathTracingMaterial.materialDataTextureSize = {
            x: material.textureWidth,
            y: material.textureHeight
        };

        if (!this._supportsTextureArrays()) {
            console.warn('[PathTracing] Texture arrays require WebGL2. Scene materials will fall back to factors only.');
            this._disposeSceneTextureArrays();
            this.ready = true;
            return;
        }

        this._setSceneMaterialTextureArrays(material.textures);
        this.ready = true;
    }

    setSize(width, height, pixelRatio = this.renderer.getPixelRatio()) {
        const displayWidth = Math.max(1, Math.floor(width));
        const displayHeight = Math.max(1, Math.floor(height));

        if (
            this.displayWidth === displayWidth
            && this.displayHeight === displayHeight
            && this.pixelRatio === pixelRatio
        ) {
            return;
        }

        this.displayWidth = displayWidth;
        this.displayHeight = displayHeight;
        this.pixelRatio = pixelRatio;
        this.renderer.setPixelRatio(pixelRatio);
        this.renderer.setSize(displayWidth, displayHeight);
        this.renderer.getDrawingBufferSize(this.drawingBufferSize);

        const renderWidth = Math.floor(this.drawingBufferSize.x);
        const renderHeight = Math.floor(this.drawingBufferSize.y);
        this.traceRenderTarget.setSize(renderWidth, renderHeight);
        this.outRenderTarget.setSize(renderWidth, renderHeight);
        this.diagnosticSummaryRenderTarget.setSize(renderWidth, renderHeight);
        this.diagnosticMetricsRenderTarget.setSize(renderWidth, renderHeight);
        this._causticTargets().forEach((target) => target.setSize(renderWidth, renderHeight));

        this.pathTracingMaterial.resolution = { x: renderWidth, y: renderHeight };
        this.outputMaterial.diagnosticMaxBounce = this.pathTracingMaterial.maxBounce;
    }

    // Light tracing for caustics: each completed camera sample is followed
    // by photonGridSize^2 photons. While it is on, camera paths leave the
    // light paths it covers to it. Takes effect from the next reset, which
    // this call performs.
    setCausticPass(enabled, photonGridSize = 256) {
        this._disposeCausticPass();
        if (enabled) {
            const photonCount = photonGridSize * photonGridSize;
            const geometry = new BufferGeometry();
            geometry.setAttribute('position', new BufferAttribute(new Float32Array(photonCount * 3), 3));
            const { uniforms } = this.pathTracingMaterial;
            const sdfUniforms = Object.fromEntries((this.sdf?.uniformNames ?? []).map((name) => [name, uniforms[name]]));
            const points = new Points(geometry, new PhotonSplatMaterial(
                { ...pickSceneUniforms(uniforms), ...sdfUniforms },
                this.sceneShader
            ));
            points.frustumCulled = false;

            // Blending into 32-bit float targets needs EXT_float_blend.
            const splatType = this.renderer.extensions.has('EXT_float_blend') ? FloatType : HalfFloatType;
            this.caustic = {
                photonGridSize,
                photonCount,
                passes: 0,
                points,
                scene: new Scene().add(points),
                splatTarget: createFloatTarget(splatType),
                accumulateTargets: [createFloatTarget(), createFloatTarget()],
                accumulateQuad: new FullScreenQuad(new CausticAccumulateMaterial()),
            };
            const { width, height } = this.traceRenderTarget;
            this._causticTargets().forEach((target) => target.setSize(width, height));
        }
        this._updateCausticUniform();
        this.reset();
    }

    get causticPasses() {
        return this.caustic?.passes ?? 0;
    }

    get photonCount() {
        return this.caustic?.photonCount ?? 0;
    }

    _causticTargets() {
        return this.caustic ? [this.caustic.splatTarget, ...this.caustic.accumulateTargets] : [];
    }

    _updateCausticUniform() {
        this.pathTracingMaterial.causticPass = this.caustic && this.pathTracingMaterial.lightCount > 0 ? 1 : 0;
    }

    _isCausticPassActive() {
        return this.pathTracingMaterial.causticPass !== 0 && this.pathTracingMaterial.debugMode === 0;
    }

    _disposeCausticPass() {
        if (!this.caustic) {
            return;
        }
        const { points, accumulateQuad } = this.caustic;
        points.geometry.dispose();
        points.material.dispose();
        accumulateQuad.material.dispose();
        accumulateQuad.dispose();
        this._causticTargets().forEach((target) => target.dispose());
        this.caustic = null;
        this.outputMaterial.causticTexture = null;
        this.outputMaterial.causticWeight = 0;
    }

    _renderCausticPass() {
        const { renderer, camera, caustic, pathTracingMaterial } = this;
        const { splatTarget, accumulateTargets, accumulateQuad, points } = caustic;
        const { uniforms } = points.material;
        const { center, radius } = this.compiledScene.bounds;

        pathTracingMaterial.sceneBoundsCenter.fromArray(center);
        pathTracingMaterial.sceneBoundsRadius = radius;
        uniforms.causticPassIndex.value = caustic.passes;
        uniforms.photonGridSize.value = caustic.photonGridSize;
        uniforms.photonCount.value = caustic.photonCount;
        uniforms.causticViewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        camera.getWorldPosition(uniforms.causticCameraPosition.value);
        camera.getWorldDirection(uniforms.causticCameraForward.value);
        uniforms.causticPixelArea.value = getCameraPixelArea(camera, splatTarget.width, splatTarget.height);

        const clearColor = renderer.getClearColor(new Color());
        const clearAlpha = renderer.getClearAlpha();
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(splatTarget);
        renderer.clear();
        renderer.render(caustic.scene, this.traceCamera);
        renderer.setClearColor(clearColor, clearAlpha);

        const [accumulated, next] = accumulateTargets;
        accumulateQuad.material.uniforms.accumulatedTexture.value = accumulated.texture;
        accumulateQuad.material.uniforms.passTexture.value = splatTarget.texture;
        accumulateQuad.material.uniforms.passWeight.value = 1 / (caustic.passes + 1);
        renderer.setRenderTarget(next);
        accumulateQuad.render(renderer);

        caustic.accumulateTargets = [next, accumulated];
        caustic.passes++;
        this.outputMaterial.causticTexture = next.texture;
        this.outputMaterial.causticWeight = 1;
    }

    _renderTile(target, { x, y, width, height }) {
        target.scissor.set(x, y, width, height);
        target.scissorTest = this.tileCount > 1;
        this.renderer.setRenderTarget(target);
        this.renderer.render(this.traceScene, this.traceCamera);
        target.scissorTest = false;
    }

    // Shows the latest completed sample, then overlays the tiles the current
    // pass has already traced. Untraced tiles keep the completed sample instead
    // of the older accumulation still stored in `traceRenderTarget`.
    _renderOutput() {
        const { renderer, outputMaterial, outputQuad, traceRenderTarget } = this;
        renderer.setRenderTarget(null);
        outputMaterial.renderTexture = this.outRenderTarget.texture;
        outputQuad.render(renderer);

        if (this.tileIndex === 0) {
            return;
        }

        const pixelRatio = renderer.getPixelRatio();
        outputMaterial.renderTexture = traceRenderTarget.texture;
        renderer.setScissorTest(true);
        for (let index = 0; index < this.tileIndex; index++) {
            const { x, y, width, height } = getTileRect(
                index,
                this.tilesX,
                this.tilesY,
                traceRenderTarget.width,
                traceRenderTarget.height
            );
            renderer.setScissor(x / pixelRatio, y / pixelRatio, width / pixelRatio, height / pixelRatio);
            outputQuad.render(renderer);
        }
        renderer.setScissorTest(false);
    }

    // Traces `tileSteps` tiles and presents the result. Passing `tileCount`
    // traces a whole sample in one call.
    update(tileSteps = 1) {
        if (this.disposed) {
            return;
        }

        if (!this.task) {

            this.task = renderTask.call(this);

        }

        for (let step = 0; step < tileSteps; step++) {
            this.task.next();
        }
        this._renderOutput();
    }

    setRasterFallbackRenderer(callback) {
        this.rasterFallbackRenderer = callback ?? null;
    }

    renderRasterFallback() {
        if (!this.rasterFallbackRenderer) {
            return false;
        }

        this.rasterFallbackRenderer({
            renderer: this.renderer,
            scene: this.scene,
            camera: this.camera,
            pathTracer: this,
        });
        return true;
    }

    setReady(ready) {
        this.ready = ready;
    }

    isReady() {
        return this.ready;
    }

    reset() {
        const currentRenderTarget = this.renderer.getRenderTarget();
        const clearColor = this.renderer.getClearColor(new Color());
        const clearAlpha = this.renderer.getClearAlpha();

        this.samples = 0;
        this.tileIndex = 0;

        this.renderer.setClearColor(0x000000, 0);

        this.renderer.setRenderTarget(this.traceRenderTarget);
        this.renderer.clear();

        this.renderer.setRenderTarget(this.outRenderTarget);
        this.renderer.clear();

        this.renderer.setRenderTarget(this.diagnosticSummaryRenderTarget);
        this.renderer.clear();

        this.renderer.setRenderTarget(this.diagnosticMetricsRenderTarget);
        this.renderer.clear();

        this._causticTargets().forEach((target) => {
            this.renderer.setRenderTarget(target);
            this.renderer.clear();
        });
        if (this.caustic) {
            this.caustic.passes = 0;
        }
        this.outputMaterial.causticWeight = 0;

        this.renderer.setClearColor(clearColor, clearAlpha);
        this.renderer.setRenderTarget(currentRenderTarget);
    }

    dispose() {
        if (this.disposed) {
            return;
        }

        this.disposed = true;
        this.task = null;
        this.ready = false;
        this.rasterFallbackRenderer = null;

        this._disposeSceneTextureArrays();
        this._disposeCausticPass();
        this.traceScene.remove(this.pathTracingQuad);
        this.pathTracingQuad.geometry.dispose();
        this.pathTracingMaterial.dispose();
        this.outputMaterial.dispose();
        this.outputQuad.dispose();
        this.traceRenderTarget.dispose();
        this.outRenderTarget.dispose();
        this.diagnosticSummaryRenderTarget.dispose();
        this.diagnosticMetricsRenderTarget.dispose();
    }

}

export { PathTracer };
