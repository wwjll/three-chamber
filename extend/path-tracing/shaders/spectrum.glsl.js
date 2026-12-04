import {
    cieLobes,
    fraunhoferLines,
    maxWavelength,
    minWavelength,
    spectrumNormalization,
    xyzToLinearSrgb,
} from '../Spectrum.js'

// GLSL float literals need a decimal point or an exponent.
function glslFloat(value) {
    const text = String(value);
    return /[.e]/.test(text) ? text : `${text}.0`;
}

function glslVec3(values) {
    return `vec3(${values.map(glslFloat).join(', ')})`;
}

function lobeSum(lobes) {
    return lobes
        .map(([weight, mean, below, above]) => `${glslFloat(weight)} * spectrumLobe(wavelength, ${glslFloat(mean)}, ${glslFloat(below)}, ${glslFloat(above)})`)
        .join(' + ');
}

// Mirrors extend/path-tracing/Spectrum.js; the constants are generated from
// it so the shader and the JavaScript reference cannot drift apart.
const Spectrum = /* glsl */`
    #define SPECTRUM_MIN_WAVELENGTH ${glslFloat(minWavelength)}
    #define SPECTRUM_MAX_WAVELENGTH ${glslFloat(maxWavelength)}
    const vec3 SPECTRUM_NORMALIZATION = ${glslVec3(spectrumNormalization)};

    float spectrumLobe(float wavelength, float mean, float below, float above) {
        float t = (wavelength - mean) / (wavelength < mean ? below : above);
        return exp(-0.5 * t * t);
    }

    float sampleWavelength(float u) {
        return SPECTRUM_MIN_WAVELENGTH + (SPECTRUM_MAX_WAVELENGTH - SPECTRUM_MIN_WAVELENGTH) * u;
    }

    // Linear sRGB weight of one wavelength; its mean over the sampled range
    // is (1, 1, 1).
    vec3 spectralWeight(float wavelength) {
        vec3 xyz = vec3(
            ${lobeSum(cieLobes.x)},
            ${lobeSum(cieLobes.y)},
            ${lobeSum(cieLobes.z)}
        );
        vec3 rgb = vec3(
            dot(${glslVec3(xyzToLinearSrgb[0])}, xyz),
            dot(${glslVec3(xyzToLinearSrgb[1])}, xyz),
            dot(${glslVec3(xyzToLinearSrgb[2])}, xyz)
        );
        return max(rgb, vec3(0.0)) * SPECTRUM_NORMALIZATION;
    }

    // Cauchy fit through n(lambda_d) = ior with Abbe number 20 / dispersion.
    float dispersiveIor(float ior, float dispersion, float wavelength) {
        if(dispersion <= 0.0) {
            return ior;
        }
        float abbeNumber = 20.0 / dispersion;
        float inverseF = 1e6 / (${glslFloat(fraunhoferLines.F)} * ${glslFloat(fraunhoferLines.F)});
        float inverseC = 1e6 / (${glslFloat(fraunhoferLines.C)} * ${glslFloat(fraunhoferLines.C)});
        float inverseD = 1e6 / (${glslFloat(fraunhoferLines.d)} * ${glslFloat(fraunhoferLines.d)});
        float b = (ior - 1.0) / (abbeNumber * (inverseF - inverseC));
        float a = ior - b * inverseD;
        return a + b * 1e6 / (wavelength * wavelength);
    }
`

export { Spectrum };
