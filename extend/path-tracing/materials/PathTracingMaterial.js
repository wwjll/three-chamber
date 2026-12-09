import { MaterialBase } from '../materials/MaterialBase.js'
import { GLSL3, Vector2, Vector3 } from 'three';

import { createSceneUniforms } from './SceneUniforms.js'
import { SceneShader } from '../shaders/scene.glsl.js'
import { Common } from '../shaders/common.glsl.js'

function createPathTracingFragmentShader(sceneShader) {
    return /* glsl */`
        precision highp float;
        precision highp int;

        out highp vec4 pc_fragColor;
        uniform float samples;
        uniform vec2 resolution;
        uniform vec3 cameraOrigin;
        uniform mat4 matrixWorld;
        uniform mat4 projectionMatrixInverse;
        uniform sampler2D outTexture;
        uniform int debugMode;
        uniform int diagnosticOutput;
        uniform float diagnosticExtremeThreshold;

        ${sceneShader}
        ${Common}
    `
}

class PathTracingMaterial extends MaterialBase {
    constructor() {
        super({

            glslVersion: GLSL3,

            transparent: false,

            depthWrite: false,

            depthTest: false,

            uniforms: {
                ...createSceneUniforms(),
                samples: { value: 0 },
                resolution: { value: new Vector2(1, 1) },
                cameraOrigin: { value: new Vector3() },
                matrixWorld: { value: null },
                projectionMatrixInverse: { value: null },
                outTexture: { value: null },
                debugMode: { value: 0 },
                diagnosticOutput: { value: 0 },
                diagnosticExtremeThreshold: { value: 100.0 },
            },

            vertexShader: /* glsl */`
                void main() {
                    gl_Position = vec4(position, 1.0);
                }
            `,
            fragmentShader: createPathTracingFragmentShader(SceneShader)
        })
    }
}

export { createPathTracingFragmentShader, PathTracingMaterial };
