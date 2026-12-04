import assert from 'node:assert/strict';
import test from 'node:test';

import {
    dispersiveIor,
    fraunhoferLines,
    maxWavelength,
    minWavelength,
    sampleWavelength,
    spectralWeight,
    spectrumNormalization,
} from '../../extend/path-tracing/Spectrum.js';
import { Spectrum } from '../../extend/path-tracing/shaders/spectrum.glsl.js';

test('spectral weights are non-negative and average to white', () => {
    const steps = 10000;
    const sum = [0, 0, 0];
    for (let index = 0; index < steps; index++) {
        const weight = spectralWeight(sampleWavelength((index + 0.5) / steps));
        weight.forEach((value, channel) => {
            assert.ok(value >= 0, `negative weight ${value}`);
            sum[channel] += value;
        });
    }
    sum.forEach((value, channel) => {
        assert.ok(Math.abs(value / steps - 1) < 1e-3, `channel ${channel}: ${value / steps}`);
    });
    assert.equal(sampleWavelength(0), minWavelength);
    assert.equal(sampleWavelength(1), maxWavelength);
});

test('the Cauchy fit reproduces the IOR and the Abbe number', () => {
    const ior = 1.6;
    const dispersion = 0.6;
    const abbeNumber = 20 / dispersion;
    const index = (wavelength) => dispersiveIor(ior, dispersion, wavelength);

    assert.ok(Math.abs(index(fraunhoferLines.d) - ior) < 1e-12);
    assert.ok(Math.abs(index(fraunhoferLines.F) - index(fraunhoferLines.C) - (ior - 1) / abbeNumber) < 1e-12);
    assert.ok(index(450) > index(650), 'blue refracts more than red');
    for (const wavelength of [400, 550, 700]) {
        assert.equal(dispersiveIor(ior, 0, wavelength), ior);
    }
});

test('the shader spectrum uses the JavaScript constants', () => {
    const normalization = Spectrum.match(/SPECTRUM_NORMALIZATION = vec3\(([^)]*)\)/)[1].split(',').map(Number);
    assert.deepEqual(normalization, [...spectrumNormalization]);
    assert.match(Spectrum, new RegExp(`#define SPECTRUM_MIN_WAVELENGTH ${minWavelength}\\.0`));
    assert.match(Spectrum, new RegExp(`#define SPECTRUM_MAX_WAVELENGTH ${maxWavelength}\\.0`));
    assert.match(Spectrum, /float abbeNumber = 20\.0 \/ dispersion;/);
    assert.match(Spectrum, /return max\(rgb, vec3\(0\.0\)\) \* SPECTRUM_NORMALIZATION;/);
});
