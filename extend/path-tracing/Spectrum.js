/**
 * Wavelength sampling and dispersion for an RGB path tracer. A path picks one
 * wavelength uniformly in [minWavelength, maxWavelength] nm and carries
 * `spectralWeight(lambda)`, whose expected value over that range is exactly
 * (1, 1, 1), so averaging many paths reproduces white light.
 */

const minWavelength = 380;
const maxWavelength = 730;
const integrationSteps = 3500;

// Fraunhofer lines (nm) that define the refractive index n_d and the Abbe
// number V = (n_d - 1) / (n_F - n_C).
const fraunhoferLines = Object.freeze({ d: 587.56, F: 486.13, C: 656.27 });

// Wyman, Sloan and Shirley 2013, "Simple Analytic Approximations to the CIE
// XYZ Color Matching Functions", multi-lobe fit. Each lobe is
// [weight, mean, sigma below the mean, sigma above the mean].
const cieLobes = Object.freeze({
    x: [[1.056, 599.8, 37.9, 31.0], [0.362, 442.0, 16.0, 26.7], [-0.065, 501.1, 20.4, 26.2]],
    y: [[0.821, 568.8, 46.9, 40.5], [0.286, 530.9, 16.3, 31.1]],
    z: [[1.217, 437.0, 11.8, 36.0], [0.681, 459.0, 26.0, 13.8]],
});

// CIE XYZ to linear sRGB (D65), row major.
const xyzToLinearSrgb = Object.freeze([
    [3.2404542, -1.5371385, -0.4985314],
    [-0.9692660, 1.8760108, 0.0415560],
    [0.0556434, -0.2040259, 1.0572252],
]);

function evaluateLobes(lobes, wavelength) {
    return lobes.reduce((sum, [weight, mean, below, above]) => {
        const t = (wavelength - mean) / (wavelength < mean ? below : above);
        return sum + weight * Math.exp(-0.5 * t * t);
    }, 0);
}

// Spectral colors lie outside the sRGB gamut, so negative channels are
// clipped; the per-channel normalization below restores a white average.
function unnormalizedRgb(wavelength) {
    const xyz = [cieLobes.x, cieLobes.y, cieLobes.z].map((lobes) => evaluateLobes(lobes, wavelength));
    return xyzToLinearSrgb.map((row) => Math.max(0, row[0] * xyz[0] + row[1] * xyz[1] + row[2] * xyz[2]));
}

function computeNormalization() {
    const sum = [0, 0, 0];
    const step = (maxWavelength - minWavelength) / integrationSteps;
    for (let index = 0; index < integrationSteps; index++) {
        unnormalizedRgb(minWavelength + (index + 0.5) * step).forEach((value, channel) => {
            sum[channel] += value;
        });
    }
    return sum.map((value) => integrationSteps / value);
}

const spectrumNormalization = Object.freeze(computeNormalization());

function sampleWavelength(u) {
    return minWavelength + (maxWavelength - minWavelength) * u;
}

function spectralWeight(wavelength) {
    return unnormalizedRgb(wavelength).map((value, channel) => value * spectrumNormalization[channel]);
}

// Two-term Cauchy equation n = A + B / lambda^2 (lambda in micrometres),
// fitted to n(lambda_d) = ior and n_F - n_C = (ior - 1) / V. glTF
// KHR_materials_dispersion defines dispersion = 20 / V.
function dispersiveIor(ior, dispersion, wavelength) {
    if (dispersion <= 0) {
        return ior;
    }
    const abbeNumber = 20 / dispersion;
    const inverseSquare = (nanometres) => 1e6 / (nanometres * nanometres);
    const b = (ior - 1) / (abbeNumber * (inverseSquare(fraunhoferLines.F) - inverseSquare(fraunhoferLines.C)));
    const a = ior - b * inverseSquare(fraunhoferLines.d);
    return a + b * inverseSquare(wavelength);
}

export {
    cieLobes,
    dispersiveIor,
    fraunhoferLines,
    maxWavelength,
    minWavelength,
    sampleWavelength,
    spectralWeight,
    spectrumNormalization,
    unnormalizedRgb,
    xyzToLinearSrgb,
};
