import { BoxGeometry, Color, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';

const matrix = new Matrix4();
const rotation = new Quaternion();
const position = new Vector3();
const scale = new Vector3();
const color = new Color();

/**
 * Draws every loaded box of a RoamingWorld in one instanced draw. Each box
 * keeps its own color. Call `sync(world)` each frame; it only rewrites the
 * instances when the world's loaded set has changed.
 */
export class RoamingBoxMesh extends InstancedMesh {
    constructor(capacity, material) {
        super(new BoxGeometry(1, 1, 1), material, capacity);
        this.capacity = capacity;
        this.count = 0;
        this.syncedVersion = -1;
    }

    sync(world) {
        if (world.version === this.syncedVersion) {
            return false;
        }
        if (world.boxCount > this.capacity) {
            throw new Error(`RoamingBoxMesh: ${world.boxCount} loaded boxes exceed the capacity of ${this.capacity}.`);
        }
        let index = 0;
        world.forEachBox(({ center, half, color: hex }) => {
            matrix.compose(position.fromArray(center), rotation, scale.set(half[0] * 2, half[1] * 2, half[2] * 2));
            this.setMatrixAt(index, matrix);
            this.setColorAt(index, color.setHex(hex));
            index++;
        });
        this.count = index;
        this.instanceMatrix.needsUpdate = true;
        if (this.instanceColor) {
            this.instanceColor.needsUpdate = true;
        }
        // Raycasting and frustum culling read these bounds, so they must follow the loaded set.
        this.computeBoundingBox();
        this.computeBoundingSphere();
        this.syncedVersion = world.version;
        return true;
    }
}
