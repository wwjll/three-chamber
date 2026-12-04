import { gpuSceneLayout } from './GpuSceneLayout.js'

const texelsPerTriangle = gpuSceneLayout.triangle.texels;
const texelsPerBVHNode = gpuSceneLayout.bvhNode.texels;
const texelsPerMaterial = gpuSceneLayout.material.texels;
const texelsPerLight = gpuSceneLayout.light.texels;
const fixedDataTextureWidth = gpuSceneLayout.textureWidth;
const bvhLeafSize = gpuSceneLayout.bvhNode.leafSize;
const maxPathBounces = gpuSceneLayout.limits.maxBounces;
const maxTransparentSteps = gpuSceneLayout.limits.maxTransparentSteps;
const maxLights = gpuSceneLayout.limits.maxLights;

export {
    bvhLeafSize,
    texelsPerTriangle,
    texelsPerBVHNode,
    texelsPerMaterial,
    texelsPerLight,
    fixedDataTextureWidth,
    maxPathBounces,
    maxTransparentSteps,
    maxLights,
}
