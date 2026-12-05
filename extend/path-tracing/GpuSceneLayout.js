import { BVH_NODE_WORDS } from '../partition/bvh/BVHLayout.js'

const floatsPerTexel = 4;

const gpuSceneLayout = Object.freeze({
    version: 6,
    // WebGL2 guarantees a 2048 texel MAX_TEXTURE_SIZE, so this width fits every GPU.
    textureWidth: 2048,
    triangle: Object.freeze({
        texels: 8,
        stride: 8 * floatsPerTexel,
    }),
    // RGBA32UI texels holding the extend/partition node words unchanged.
    bvhNode: Object.freeze({
        texels: BVH_NODE_WORDS / floatsPerTexel,
        stride: BVH_NODE_WORDS,
        leafSize: 8,
    }),
    material: Object.freeze({
        texels: 6,
        stride: 6 * floatsPerTexel,
    }),
    // Texels: position and type; radiance and rect area; direction and spot
    // outer cosine; rect half width and spot inner cosine; rect half height.
    light: Object.freeze({
        texels: 5,
        stride: 5 * floatsPerTexel,
    }),
    limits: Object.freeze({
        maxBounces: 8,
        maxTransparentSteps: 8,
        maxLights: 16,
    }),
});

export {
    floatsPerTexel,
    gpuSceneLayout,
};
