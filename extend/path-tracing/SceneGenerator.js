import {
    ClampToEdgeWrapping,
    Color,
    DataTexture,
    DoubleSide,
    FloatType,
    Matrix3,
    NearestFilter,
    NoColorSpace,
    RGBAFormat,
    RGBAIntegerFormat,
    Texture,
    UnsignedIntType,
    Vector3,
    Vector4,
} from 'three';

import { buildBVH } from '../partition/bvh/buildBVH.js'
import { getBVHStats } from '../partition/bvh/queryBVH.js'
import { refitTriangles } from '../partition/bvh/refitBVH.js'
import { computeTriangleBounds } from '../partition/triangles.js'
import {
    texelsPerTriangle,
    texelsPerBVHNode,
    texelsPerMaterial,
    texelsPerLight,
    fixedDataTextureWidth,
    bvhLeafSize,
} from './Constants.js'
import { gpuSceneLayout } from './GpuSceneLayout.js'
import { collectLights, writeLights } from './Lights.js'

const vertexPosition = new Vector3();
const vertexNormal = new Vector3();
const morphTarget = new Vector3();
const morphSum = new Vector3();
const edge = new Vector3();
const skinnedNormal = new Vector4();
const normalMatrix = new Matrix3();
// Keeps a black attenuation channel finite; it still absorbs everything
// within a tiny fraction of its attenuation distance.
const minAttenuationColor = 1e-6;
// A refit tree is rebuilt once its SAH cost exceeds this multiple of the
// cost right after its last build, as in examples/bvhCompare.js.
const defaultRebuildThreshold = 1.5;
const bvhBuildOptions = { leafThreshold: bvhLeafSize };

function getTriangleCount(geometry) {
    return (geometry.index ?? geometry.getAttribute('position')).count / 3;
}

// three.js and KHR_materials_volume define attenuationColor as the color white
// light turns after attenuationDistance in the medium. Beer-Lambert then gives
// the absorption coefficient -ln(color) / distance per channel. Materials
// without a volume, or with the default infinite distance, absorb nothing.
function writeAbsorptionCoefficient(material, target, offset) {
    const color = material?.attenuationColor;
    const distance = material?.attenuationDistance ?? Infinity;
    for (const [channel, component] of ['r', 'g', 'b'].entries()) {
        target[offset + channel] = color
            ? -Math.log(Math.max(color[component], minAttenuationColor)) / distance
            : 0.0;
    }
}

function getTextureHeight(texelCount) {
    return Math.max(1, Math.ceil(texelCount / fixedDataTextureWidth));
}

function createDataTexture(data, textureHeight, format, type, unpackAlignment) {
    const texture = new DataTexture(
        data,
        fixedDataTextureWidth,
        textureHeight,
        format,
        type,
        Texture.DEFAULT_MAPPING,
        ClampToEdgeWrapping,
        ClampToEdgeWrapping,
        NearestFilter,
        NearestFilter,
        1
    );
    texture.colorSpace = NoColorSpace;
    texture.flipY = false;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    texture.unpackAlignment = unpackAlignment;
    return texture;
}

// Blends morph target normals the way Mesh.getVertexPosition blends
// positions and the three.js morphnormal_vertex chunk blends normals:
// relative targets add weighted deltas, absolute targets add weighted
// differences from the base normal.
function applyMorphNormals(mesh, vertex, target) {
    const { morphAttributes, morphTargetsRelative } = mesh.geometry;
    const influences = mesh.morphTargetInfluences;
    if (!morphAttributes.normal || !influences) {
        return target;
    }

    morphSum.set(0, 0, 0);
    morphAttributes.normal.forEach((attribute, morph) => {
        const influence = influences[morph];
        if (influence === 0) {
            return;
        }
        morphTarget.fromBufferAttribute(attribute, vertex);
        if (!morphTargetsRelative) {
            morphTarget.sub(target);
        }
        morphSum.addScaledVector(morphTarget, influence);
    });
    return target.add(morphSum);
}

// Writes world-space positions and normals for every vertex of the mesh.
// getVertexPosition applies morph targets and skinning from the bones'
// matrixWorld and returns local space, so call it after updateMatrixWorld.
// Normals follow the same order as three.js shaders: morph targets first,
// then the bone matrices with w = 0 as in the skinnormal_vertex chunk.
function writeWorldVertices(mesh, positions, normals) {
    const { geometry, matrixWorld } = mesh;
    const normal = geometry.getAttribute('normal');
    const vertexCount = geometry.getAttribute('position').count;
    normalMatrix.getNormalMatrix(matrixWorld);

    for (let vertex = 0; vertex < vertexCount; vertex++) {
        mesh.getVertexPosition(vertex, vertexPosition).applyMatrix4(matrixWorld).toArray(positions, 3 * vertex);
        if (normal) {
            applyMorphNormals(mesh, vertex, vertexNormal.fromBufferAttribute(normal, vertex));
            if (mesh.isSkinnedMesh) {
                skinnedNormal.set(vertexNormal.x, vertexNormal.y, vertexNormal.z, 0);
                mesh.applyBoneTransform(vertex, skinnedNormal);
                vertexNormal.set(skinnedNormal.x, skinnedNormal.y, skinnedNormal.z);
            }
            vertexNormal.applyNormalMatrix(normalMatrix).toArray(normals, 3 * vertex);
        }
    }
}

// Gives every corner of the triangles the face normal, for meshes without
// a normal attribute.
function writeFaceNormals(positions, normals, firstTriangle, triangleCount) {
    for (let triangle = firstTriangle; triangle < firstTriangle + triangleCount; triangle++) {
        const offset = 9 * triangle;
        vertexPosition.fromArray(positions, offset);
        vertexNormal.fromArray(positions, offset + 3).sub(vertexPosition);
        edge.fromArray(positions, offset + 6).sub(vertexPosition);
        vertexNormal.cross(edge).normalize();
        for (let corner = 0; corner < 3; corner++) {
            vertexNormal.toArray(normals, offset + 3 * corner);
        }
    }
}

// Triangle slot k of the texture holds triangle primitiveIndices[k], so a
// leaf's primitive offset is also its first triangle slot.
// The loops copy element by element because per-triangle subarray views
// would allocate several objects per triangle on every animated frame.
function writeTriangles(data, { positions, normals, uvs, materialIndices }, primitiveIndices) {
    const stride = gpuSceneLayout.triangle.stride;
    for (let slot = 0; slot < primitiveIndices.length; slot++) {
        const triangle = primitiveIndices[slot];
        const offset = stride * slot;
        for (let component = 0; component < 9; component++) {
            data[offset + component] = positions[9 * triangle + component];
            data[offset + 9 + component] = normals[9 * triangle + component];
        }
        for (let component = 0; component < 6; component++) {
            data[offset + 18 + component] = uvs[6 * triangle + component];
        }
        data[offset + 24] = materialIndices[triangle];
    }
}

function createTriangleBuffer(triangleCount) {
    const textureHeight = getTextureHeight(texelsPerTriangle * triangleCount);
    const data = new Float32Array(fixedDataTextureWidth * textureHeight * 4);
    return {
        dataTexture: createDataTexture(data, textureHeight, RGBAFormat, FloatType, 8),
        textureWidth: fixedDataTextureWidth,
        textureHeight,
    };
}

// The 32-byte nodes are uploaded unchanged as two RGBA32UI texels.
function createBVHBuffer(nodeCapacity) {
    const textureHeight = getTextureHeight(texelsPerBVHNode * nodeCapacity);
    const data = new Uint32Array(fixedDataTextureWidth * textureHeight * 4);
    return {
        dataTexture: createDataTexture(data, textureHeight, RGBAIntegerFormat, UnsignedIntType, 4),
        textureWidth: fixedDataTextureWidth,
        textureHeight,
    };
}

function createLightBuffer(lights) {
    const textureHeight = getTextureHeight(texelsPerLight * lights.length);
    const data = new Float32Array(fixedDataTextureWidth * textureHeight * 4);
    writeLights(lights, data);
    return {
        dataTexture: createDataTexture(data, textureHeight, RGBAFormat, FloatType, 8),
        textureWidth: fixedDataTextureWidth,
        textureHeight,
        count: lights.length,
    };
}

// The bounding sphere of the box around all triangles. Directional lights
// emit caustic photons from a disc of this radius.
function computeBounds(positions) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let index = 0; index < positions.length; index += 3) {
        for (let axis = 0; axis < 3; axis++) {
            min[axis] = Math.min(min[axis], positions[index + axis]);
            max[axis] = Math.max(max[axis], positions[index + axis]);
        }
    }
    const center = min.map((value, axis) => (value + max[axis]) / 2);
    const radius = Math.hypot(...max.map((value, axis) => (value - min[axis]) / 2));
    return { center, radius };
}

class SceneGenerator {

    constructor(model, options = {}) {
        this.model = model;
        this.meshFilter = options.meshFilter || null;
        this.dynamic = options.dynamic ?? false;
        this.lights = options.lights ?? true;
        this.materials = [];
        this.materialIndexMap = new Map();
        this.textureSlotMaps = {
            albedo: new Map(),
            normal: new Map(),
            metallicRoughness: new Map(),
            emissive: new Map(),
        };
        this.textureSlots = {
            albedo: [],
            normal: [],
            metallicRoughness: [],
            emissive: [],
        };
    }

    registerTexture(type, texture) {
        if (!texture) {
            return -1;
        }

        const textureSlotMap = this.textureSlotMaps[type];
        const textureSlots = this.textureSlots[type];
        const key = texture.uuid;

        if (textureSlotMap.has(key)) {
            return textureSlotMap.get(key);
        }

        const slotIndex = textureSlots.length;
        textureSlotMap.set(key, slotIndex);
        textureSlots.push(texture);
        return slotIndex;
    }

    registerMaterial(material) {
        const key = material?.uuid || '__default_material__';
        if (!this.materialIndexMap.has(key)) {
            this.materialIndexMap.set(key, this.materials.length);
            this.materials.push(material || null);
        }
        return this.materialIndexMap.get(key);
    }

    collectMeshes() {
        const meshes = [];
        this.model.traverse(child => {
            if (child.isMesh && (!this.meshFilter || this.meshFilter(child))) {
                meshes.push(child);
            }
        });

        if (meshes.length === 0) {
            throw new Error('[PathTracing] No meshes matched the SceneGenerator filter.');
        }
        return meshes;
    }

    writeMaterialIndices(mesh, materialIndices, firstTriangle, triangleCount) {
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const { groups } = mesh.geometry;
        const end = firstTriangle + triangleCount;

        if (materials.length > 1 && groups.length > 0) {
            groups.forEach(group => {
                const groupStart = firstTriangle + Math.floor(group.start / 3);
                const groupEnd = Math.min(end, groupStart + Math.floor(group.count / 3));
                const materialIndex = this.registerMaterial(materials[group.materialIndex] || materials[0] || null);
                materialIndices.fill(materialIndex, groupStart, groupEnd);
            });
        } else {
            materialIndices.fill(this.registerMaterial(materials[0] || null), firstTriangle, end);
        }
    }

    // Returns world-space triangles as flat arrays: nine position and nine
    // normal floats, six UV floats, and one material index per triangle.
    // UVs and material indices never change; positions and normals are
    // rewritten by writeTriangleVertices on every geometry update.
    collectTriangles(meshes) {
        let triangleCount = 0;
        let maxVertexCount = 0;
        meshes.forEach(mesh => {
            triangleCount += getTriangleCount(mesh.geometry);
            maxVertexCount = Math.max(maxVertexCount, mesh.geometry.getAttribute('position').count);
        });

        const triangles = {
            positions: new Float32Array(9 * triangleCount),
            normals: new Float32Array(9 * triangleCount),
            uvs: new Float32Array(6 * triangleCount),
            materialIndices: new Uint32Array(triangleCount),
        };
        this.vertexPositions = new Float32Array(3 * maxVertexCount);
        this.vertexNormals = new Float32Array(3 * maxVertexCount);

        let firstTriangle = 0;
        meshes.forEach(mesh => {
            const { geometry } = mesh;
            const { index } = geometry;
            const uv = geometry.getAttribute('uv');
            const meshTriangleCount = getTriangleCount(geometry);

            this.writeMaterialIndices(mesh, triangles.materialIndices, firstTriangle, meshTriangleCount);
            if (uv) {
                for (let corner = 0; corner < 3 * meshTriangleCount; corner++) {
                    const vertex = index ? index.getX(corner) : corner;
                    const target = 3 * firstTriangle + corner;
                    triangles.uvs[2 * target] = uv.getX(vertex);
                    triangles.uvs[2 * target + 1] = uv.getY(vertex);
                }
            }
            firstTriangle += meshTriangleCount;
        });

        this.writeTriangleVertices(meshes, triangles);
        return triangles;
    }

    writeTriangleVertices(meshes, { positions, normals }) {
        const { vertexPositions, vertexNormals } = this;
        let firstTriangle = 0;
        meshes.forEach(mesh => {
            const { geometry } = mesh;
            const { index } = geometry;
            const meshTriangleCount = getTriangleCount(geometry);

            writeWorldVertices(mesh, vertexPositions, vertexNormals);
            for (let corner = 0; corner < 3 * meshTriangleCount; corner++) {
                const vertex = index ? index.getX(corner) : corner;
                const target = 3 * firstTriangle + corner;
                for (let axis = 0; axis < 3; axis++) {
                    positions[3 * target + axis] = vertexPositions[3 * vertex + axis];
                    normals[3 * target + axis] = vertexNormals[3 * vertex + axis];
                }
            }

            if (!geometry.getAttribute('normal')) {
                writeFaceNormals(positions, normals, firstTriangle, meshTriangleCount);
            }
            firstTriangle += meshTriangleCount;
        });
    }

    encodeMaterials() {
        const textureHeight = getTextureHeight(texelsPerMaterial * this.materials.length);
        const materialArray = new Float32Array(fixedDataTextureWidth * textureHeight * 4);
        this.writeMaterials(materialArray);

        return {
            dataTexture: createDataTexture(materialArray, textureHeight, RGBAFormat, FloatType, 8),
            textureWidth: fixedDataTextureWidth,
            textureHeight,
            count: this.materials.length,
            textures: this.textureSlots,
        };
    }

    // Rewrites the material factors after their values changed. Textures keep
    // the slots they were compiled with, so a map the scene was compiled
    // without needs a new compile.
    updateMaterials(materialArray) {
        const slotCounts = Object.values(this.textureSlots).map(slots => slots.length);
        this.writeMaterials(materialArray);
        if (Object.values(this.textureSlots).some((slots, type) => slots.length !== slotCounts[type])) {
            throw new Error('[PathTracing] A material gained a texture the scene was compiled without; compile it again.');
        }
    }

    writeMaterials(materialArray) {
        const stride = gpuSceneLayout.material.stride;

        for (let i = 0; i < this.materials.length; ++i) {
            const material = this.materials[i];
            const color = material?.color || new Color(1, 1, 1);
            const emissive = material?.emissive || new Color(0, 0, 0);
            const emissiveIntensity = material?.emissiveIntensity ?? 1.0;
            const alphaMode = material?.transparent ? 2.0 : ((material?.alphaTest ?? 0.0) > 0.0 ? 1.0 : 0.0);
            if (
                material?.roughnessMap &&
                material?.metalnessMap &&
                material.roughnessMap.uuid !== material.metalnessMap.uuid
            ) {
                console.warn('[PathTracing] roughnessMap and metalnessMap differ; using metalnessMap as metallic-roughness texture.', material);
            }
            const metallicRoughnessTexture = material?.metalnessMap || material?.roughnessMap || null;

            materialArray[stride * i + 0] = color.r;
            materialArray[stride * i + 1] = color.g;
            materialArray[stride * i + 2] = color.b;
            materialArray[stride * i + 3] = material?.roughness ?? 1.0;

            materialArray[stride * i + 4] = material?.metalness ?? 0.0;
            materialArray[stride * i + 5] = emissive.r * emissiveIntensity;
            materialArray[stride * i + 6] = emissive.g * emissiveIntensity;
            materialArray[stride * i + 7] = emissive.b * emissiveIntensity;

            materialArray[stride * i + 8] = this.registerTexture('albedo', material?.map || null);
            materialArray[stride * i + 9] = this.registerTexture('normal', material?.normalMap || null);
            materialArray[stride * i + 10] = this.registerTexture('metallicRoughness', metallicRoughnessTexture);
            materialArray[stride * i + 11] = this.registerTexture('emissive', material?.emissiveMap || null);

            materialArray[stride * i + 12] = material?.opacity ?? 1.0;
            materialArray[stride * i + 13] = material?.normalScale?.x ?? 1.0;
            materialArray[stride * i + 14] = material?.normalScale?.y ?? 1.0;
            materialArray[stride * i + 15] = alphaMode;
            materialArray[stride * i + 16] = material?.side === DoubleSide ? 1.0 : 0.0;
            materialArray[stride * i + 17] = material?.transmission ?? 0.0;
            materialArray[stride * i + 18] = material?.ior ?? 1.5;
            materialArray[stride * i + 19] = material?.thickness ?? 0.0;

            writeAbsorptionCoefficient(material, materialArray, stride * i + 20);
            materialArray[stride * i + 23] = material?.dispersion ?? 0.0;
        }
    }

    generate() {
        this.model.updateWorldMatrix(true, true);

        const startTime = performance.now();
        const meshes = this.collectMeshes();
        const triangles = this.collectTriangles(meshes);
        const collectTime = performance.now();
        const triangleBounds = computeTriangleBounds(triangles.positions);
        const bvh = buildBVH(triangleBounds, bvhBuildOptions);
        const buildTime = performance.now();
        // A binary tree over n primitives has at most 2n - 1 nodes, so every
        // rebuild of a dynamic scene fits the texture it starts with.
        const triangle = createTriangleBuffer(bvh.primitiveCount);
        const encodedBVH = createBVHBuffer(this.dynamic ? 2 * bvh.primitiveCount - 1 : bvh.nodeCount);
        writeTriangles(triangle.dataTexture.image.data, triangles, bvh.primitiveIndices);
        encodedBVH.dataTexture.image.data.set(bvh.uint32);
        const material = this.encodeMaterials();
        const light = createLightBuffer(this.lights ? collectLights(this.model) : []);
        const encodeTime = performance.now();
        const bvhStats = getBVHStats(bvh);

        if (this.dynamic) {
            Object.assign(this, {
                meshes,
                triangles,
                triangleBounds,
                tree: bvh,
                triangleBuffer: triangle,
                bvhBuffer: encodedBVH,
                baseSahCost: bvhStats.sahCost,
            });
        }

        return {
            triangle,
            bvh: encodedBVH,
            material,
            light,
            lightRoot: this.lights ? this.model : null,
            materialSource: this,
            bounds: computeBounds(triangles.positions),
            dynamicGeometry: this.dynamic ? this : null,
            stats: {
                meshCount: meshes.length,
                triangleCount: bvh.primitiveCount,
                materialCount: material.count,
                lightCount: light.count,
                collectMs: collectTime - startTime,
                bvhBuildMs: buildTime - collectTime,
                encodeMs: encodeTime - buildTime,
                ...bvhStats,
            },
        };
    }

    // Rewrites the world-space triangles of a scene generated with
    // { dynamic: true } after its meshes moved, refits the BVH, and rebuilds
    // it when the refit tree's SAH cost exceeds rebuildThreshold times the
    // cost of its last build. Both data textures are rewritten in place and
    // keep their size, so a PathTracer bound to them only needs a reset.
    // refitMs excludes the SAH check; updateMs covers the whole call.
    updateGeometry({ rebuildThreshold = defaultRebuildThreshold, alwaysRebuild = false } = {}) {
        const startTime = performance.now();
        this.model.updateWorldMatrix(true, true);
        this.writeTriangleVertices(this.meshes, this.triangles);
        const collectTime = performance.now();

        const { positions } = this.triangles;
        let refitMs = 0;
        let rebuildMs = 0;
        let bvhStats = null;
        if (!alwaysRebuild) {
            refitTriangles(this.tree, positions);
            refitMs = performance.now() - collectTime;
            bvhStats = getBVHStats(this.tree);
        }

        const rebuilt = alwaysRebuild || bvhStats.sahCost > rebuildThreshold * this.baseSahCost;
        if (rebuilt) {
            const rebuildStart = performance.now();
            this.tree = buildBVH(computeTriangleBounds(positions, null, this.triangleBounds), bvhBuildOptions);
            rebuildMs = performance.now() - rebuildStart;
            bvhStats = getBVHStats(this.tree);
            this.baseSahCost = bvhStats.sahCost;
        }

        const encodeStart = performance.now();
        const { triangleBuffer, bvhBuffer } = this;
        writeTriangles(triangleBuffer.dataTexture.image.data, this.triangles, this.tree.primitiveIndices);
        bvhBuffer.dataTexture.image.data.set(this.tree.uint32);
        triangleBuffer.dataTexture.needsUpdate = true;
        bvhBuffer.dataTexture.needsUpdate = true;
        const endTime = performance.now();

        return {
            collectMs: collectTime - startTime,
            refitMs,
            rebuildMs,
            encodeMs: endTime - encodeStart,
            updateMs: endTime - startTime,
            rebuilt,
            sahRatio: bvhStats.sahCost / this.baseSahCost,
            bounds: computeBounds(positions),
            ...bvhStats,
        };
    }

}

export { SceneGenerator, defaultRebuildThreshold };
