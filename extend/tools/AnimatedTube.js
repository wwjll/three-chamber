import {
    AnimationClip,
    Bone,
    CylinderGeometry,
    Float32BufferAttribute,
    Group,
    Quaternion,
    QuaternionKeyframeTrack,
    Skeleton,
    SkinnedMesh,
    Uint16BufferAttribute,
    Vector3,
} from 'three';

function createAnimatedTube(material) {
    const height = 2;
    const boneCount = 9;
    const spacing = height / (boneCount - 1);
    const geometry = new CylinderGeometry(0.16, 0.3, height, 96, 128, false);
    geometry.translate(0, height / 2, 0);

    const position = geometry.getAttribute('position');
    const skinIndex = new Uint16Array(4 * position.count);
    const skinWeight = new Float32Array(4 * position.count);
    for (let vertex = 0; vertex < position.count; vertex++) {
        const along = position.getY(vertex) / spacing;
        const boneIndex = Math.min(Math.floor(along), boneCount - 2);
        const weight = along - boneIndex;
        const offset = 4 * vertex;
        skinIndex[offset] = boneIndex;
        skinIndex[offset + 1] = boneIndex + 1;
        skinWeight[offset] = 1 - weight;
        skinWeight[offset + 1] = weight;
    }
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndex, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(skinWeight, 4));

    const bones = [];
    for (let index = 0; index < boneCount; index++) {
        const bone = new Bone();
        bone.name = `segment${index}`;
        bone.position.y = index === 0 ? 0 : spacing;
        bones[index - 1]?.add(bone);
        bones.push(bone);
    }
    const mesh = new SkinnedMesh(geometry, material);
    mesh.add(bones[0]);
    mesh.bind(new Skeleton(bones));

    const times = Array.from({ length: 9 }, (_, index) => index * 0.25);
    const quaternion = new Quaternion();
    const axis = new Vector3();
    const tracks = bones.slice(1).map((bone, index) => {
        axis.set(index % 2, 0, 1 - (index % 2));
        const values = [];
        for (const time of times) {
            quaternion.setFromAxisAngle(axis, 0.32 * Math.sin(Math.PI * time + 0.7 * index));
            values.push(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
        }
        return new QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, values);
    });

    const root = new Group().add(mesh);
    return { root, animations: [new AnimationClip('bend', 2, tracks)] };
}

export { createAnimatedTube };
