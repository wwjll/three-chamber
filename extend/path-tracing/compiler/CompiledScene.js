import { gpuSceneLayout } from '../GpuSceneLayout.js'
import { collectLights, writeLights } from '../Lights.js'

class CompiledScene {
    constructor(encodedScene) {
        const {
            triangle,
            bvh,
            material,
            light,
            lightRoot = null,
            materialSource = null,
            bounds,
            stats,
            dynamicGeometry = null,
        } = encodedScene || {};
        if (!triangle?.dataTexture || !bvh?.dataTexture || !material?.dataTexture || !light?.dataTexture) {
            throw new Error('[PathTracing] CompiledScene requires triangle, BVH, material, and light buffers.');
        }

        this.layoutVersion = gpuSceneLayout.version;
        this.triangle = triangle;
        this.bvh = bvh;
        this.material = material;
        this.light = light;
        this.lightRoot = lightRoot;
        this.materialSource = materialSource;
        this.bounds = bounds;
        this.stats = stats;
        this.dynamicGeometry = dynamicGeometry;
        this.disposed = false;
    }

    get lightCount() {
        return this.light.count;
    }

    // Re-collects moved meshes into the triangle and BVH textures in place.
    // See SceneGenerator.updateGeometry for the options and returned timings.
    updateGeometry(options) {
        if (!this.dynamicGeometry) {
            throw new Error('[PathTracing] updateGeometry needs a scene compiled with { dynamic: true }.');
        }
        const result = this.dynamicGeometry.updateGeometry(options);
        this.bounds = result.bounds;
        return result;
    }

    // Rewrites the light texture in place after lights moved or changed
    // color, intensity, cone, or size. Adding, removing, showing, or hiding
    // a light changes the light count and needs a new compile.
    updateLights() {
        if (!this.lightRoot) {
            throw new Error('[PathTracing] updateLights needs a scene compiled with lights.');
        }
        this.lightRoot.updateWorldMatrix(true, true);
        const lights = collectLights(this.lightRoot);
        if (lights.length !== this.light.count) {
            throw new Error(
                `[PathTracing] The scene has ${lights.length} lights but was compiled with ${this.light.count}; compile it again.`
            );
        }
        writeLights(lights, this.light.dataTexture.image.data);
        this.light.dataTexture.needsUpdate = true;
    }

    // Rewrites the material texture in place after material factors such as
    // color, roughness, transmission, IOR, or attenuation changed. Swapping a
    // material or adding a texture map needs a new compile.
    updateMaterials() {
        if (!this.materialSource) {
            throw new Error('[PathTracing] updateMaterials needs a scene compiled by SceneGenerator.');
        }
        this.materialSource.updateMaterials(this.material.dataTexture.image.data);
        this.material.dataTexture.needsUpdate = true;
    }

    dispose() {
        if (this.disposed) {
            return;
        }

        this.disposed = true;
        this.dynamicGeometry = null;
        this.lightRoot = null;
        this.materialSource = null;
        this.triangle.dataTexture.dispose();
        this.bvh.dataTexture.dispose();
        this.material.dataTexture.dispose();
        this.light.dataTexture.dispose();
    }
}

export { CompiledScene };
