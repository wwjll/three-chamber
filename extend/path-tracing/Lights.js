import { Matrix4, Vector3 } from 'three';

import { maxLights } from './Constants.js'
import { gpuSceneLayout } from './GpuSceneLayout.js'

const lightTypes = Object.freeze({
    point: 0,
    spot: 1,
    directional: 2,
    rect: 3,
});

const position = new Vector3();
const target = new Vector3();
const direction = new Vector3();
const halfWidth = new Vector3();
const halfHeight = new Vector3();
const rotation = new Matrix4();

function getLightType(light) {
    if (light.isSpotLight) {
        return lightTypes.spot;
    }
    if (light.isPointLight) {
        return lightTypes.point;
    }
    if (light.isDirectionalLight) {
        return lightTypes.directional;
    }
    if (light.isRectAreaLight) {
        return lightTypes.rect;
    }
    return -1;
}

// The tracer only models the physical inverse-square falloff. three.js
// windows the falloff to zero at `distance` and raises it to `decay`; both
// would make the traced image disagree with the raster one without warning.
function assertPhysicalFalloff(light) {
    if ((light.isPointLight || light.isSpotLight) && (light.decay !== 2 || light.distance !== 0)) {
        throw new Error(
            `[PathTracing] ${light.type} "${light.name}" needs decay 2 and distance 0 `
            + `(has decay ${light.decay}, distance ${light.distance}).`
        );
    }
}

// Collects the point, spot, directional, and rect area lights that three.js
// would render: invisible lights and lights under invisible parents are
// skipped. Ambient and hemisphere lights have no path traced counterpart.
function collectLights(root) {
    const lights = [];
    root.traverseVisible((object) => {
        if (object.isLight && getLightType(object) >= 0) {
            assertPhysicalFalloff(object);
            lights.push(object);
        }
    });

    if (lights.length > maxLights) {
        throw new Error(`[PathTracing] The scene has ${lights.length} lights; the tracer supports ${maxLights}.`);
    }
    return lights;
}

// Units follow three.js physically based lighting: point and spot intensity
// is luminous intensity (falls off as 1 / d^2), directional intensity is
// irradiance at normal incidence, and rect area intensity is radiance. A
// rect light emits from its front face along its local -Z axis; like
// three.js, its extent uses the world rotation and ignores world scale.
function writeLight(light, data, offset) {
    const type = getLightType(light);
    light.getWorldPosition(position);
    direction.set(0, 0, 0);
    halfWidth.set(0, 0, 0);
    halfHeight.set(0, 0, 0);
    let area = 0;
    let cosOuter = 0;
    let cosInner = 0;

    if (type === lightTypes.spot || type === lightTypes.directional) {
        light.target.getWorldPosition(target);
        direction.subVectors(target, position).normalize();
    }
    if (type === lightTypes.spot) {
        cosOuter = Math.cos(light.angle);
        cosInner = Math.cos(light.angle * (1 - light.penumbra));
    }
    if (type === lightTypes.rect) {
        rotation.extractRotation(light.matrixWorld);
        halfWidth.set(light.width / 2, 0, 0).applyMatrix4(rotation);
        halfHeight.set(0, light.height / 2, 0).applyMatrix4(rotation);
        direction.set(0, 0, -1).applyMatrix4(rotation);
        area = light.width * light.height;
    }

    const { color, intensity } = light;
    data.set([
        position.x, position.y, position.z, type,
        color.r * intensity, color.g * intensity, color.b * intensity, area,
        direction.x, direction.y, direction.z, cosOuter,
        halfWidth.x, halfWidth.y, halfWidth.z, cosInner,
        halfHeight.x, halfHeight.y, halfHeight.z, 0,
    ], offset);
}

function writeLights(lights, data) {
    lights.forEach((light, index) => writeLight(light, data, gpuSceneLayout.light.stride * index));
}

export {
    collectLights,
    lightTypes,
    writeLights,
};
