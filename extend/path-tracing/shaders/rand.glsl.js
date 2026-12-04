const Rand =  /* glsl */`
    #define RNG_DOMAIN_PIXEL uint(1)
    #define RNG_DOMAIN_COSINE_HEMISPHERE uint(3)
    #define RNG_DOMAIN_GGX uint(5)
    #define RNG_DOMAIN_BRDF uint(6)
    #define RNG_DOMAIN_RUSSIAN_ROULETTE uint(7)
    #define RNG_DOMAIN_TRANSMISSION uint(8)
    #define RNG_DOMAIN_LIGHT_SELECT uint(9)
    #define RNG_DOMAIN_LIGHT_SAMPLE uint(10)
    #define RNG_DOMAIN_WAVELENGTH uint(11)
    #define RNG_DOMAIN_PHOTON uint(12)
    #define RNG_DOMAIN_DIELECTRIC uint(13)

    // key is the pixel for camera paths and the photon's grid cell for the
    // caustic pass, so the same code runs in fragment and vertex shaders.
    uint updateSeed(uvec2 key, float sampleCount) {
        return (
            key.x * uint(1973) +
            key.y * uint(9277) +
            uint(sampleCount) * uint(26699) +
            uint(911)
        ) | uint(1);
    }

    void setRandomBounce(uint bounce) {
        rngBounce = bounce;
    }

    void beginRandomDomain(uint domain) {
        rngDomain = domain;
        rngDimensionCounter = uint(0);
    }
    
    void wang_hash(inout uint seed) {
        seed = uint(seed ^ uint(61)) ^ uint(seed >> uint(16));
        seed *= uint(9);
        seed = seed ^ (seed >> 4);
        seed *= uint(0x27d4eb2d);
        seed = seed ^ (seed >> 15);
    }
    
    float rand() {
        // Hash a stable per-pixel/per-sample seed with explicit bounce, domain,
        // and dimension indices so mirror-like BRDFs do not expose the structure
        // of one long correlated RNG stream as reflection-space rings.
        uint value = seed;
        value ^= (rngBounce + uint(1)) * uint(1597334677);
        value ^= (rngDomain + uint(1)) * uint(3812015801);
        value ^= (rngDimensionCounter + uint(1)) * uint(2798796415);
        wang_hash(value);
        rngDimensionCounter += uint(1);
        return float(value) / 4294967296.0;
    }
  
`

export { Rand };
