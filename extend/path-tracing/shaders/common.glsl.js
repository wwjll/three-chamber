// The camera path integrator. It runs after SceneShader (scene.glsl.js) in
// the path tracing fragment shader.
const Common =  /* glsl */`
    #define RUSSIAN_ROULETTE_START_DEPTH 3

    #define PATH_TERMINATION_NONE 0
    #define PATH_TERMINATION_ENVIRONMENT 1
    #define PATH_TERMINATION_MAX_DEPTH 2
    #define PATH_TERMINATION_INVALID_BSDF 3
    #define PATH_TERMINATION_ZERO_THROUGHPUT 4
    #define PATH_TERMINATION_RUSSIAN_ROULETTE 5
    #define PATH_TERMINATION_NON_FINITE 6

    #define PATH_FAILURE_RAY uint(1)
    #define PATH_FAILURE_SURFACE uint(2)
    #define PATH_FAILURE_BSDF uint(4)
    #define PATH_FAILURE_PDF uint(8)
    #define PATH_FAILURE_THROUGHPUT uint(16)
    #define PATH_FAILURE_CONTRIBUTION uint(32)
    #define PATH_FAILURE_RADIANCE uint(64)
    #define PATH_FAILURE_EXTREME uint(128)

    Ray createCameraRay() {
        setRandomBounce(uint(0));
        beginRandomDomain(RNG_DOMAIN_PIXEL);
        vec2 pixelOffset = vec2((rand() - 0.5), (rand() - 0.5));
        vec2 uv = ((gl_FragCoord.xy + pixelOffset) / resolution) * 2.0 - 1.0;
        vec4 clipPosition = vec4(uv, 1.0, 1.0);
        vec4 viewPosition = projectionMatrixInverse * clipPosition;
        viewPosition /= max(viewPosition.w, EPSILON);
        vec3 worldPosition = (matrixWorld * viewPosition).xyz;
        vec3 direction = normalize(worldPosition - cameraOrigin);
        return Ray(cameraOrigin, direction);
    }

    PathDiagnostic createPathDiagnostic() {
        return PathDiagnostic(0, PATH_TERMINATION_NONE, -1, uint(0), uint(0), 0.0, 1.0, 0.0);
    }

    void recordPathFailure(inout PathDiagnostic diagnostic, int bounce, uint flags) {
        if(diagnostic.firstFailureBounce < 0) {
            diagnostic.firstFailureBounce = bounce;
        }
        diagnostic.failureFlags |= flags;
    }

    void inspectPathValue(
        inout PathDiagnostic diagnostic,
        int bounce,
        vec3 value,
        uint nonFiniteFlag
    ) {
        if(!isFiniteVec3(value)) {
            recordPathFailure(diagnostic, bounce, nonFiniteFlag);
            diagnostic.terminationReason = PATH_TERMINATION_NON_FINITE;
            return;
        }
        if(maxComponent(abs(value)) > diagnosticExtremeThreshold) {
            recordPathFailure(diagnostic, bounce, PATH_FAILURE_EXTREME);
        }
    }

    // Adds one radiance contribution after recording it in the diagnostic.
    // Returns false once the path has to stop on a non-finite value.
    bool addContribution(inout PathDiagnostic diagnostic, int bounce, inout vec3 radiance, vec3 contribution) {
        diagnostic.maxContribution = max(diagnostic.maxContribution, maxComponent(abs(contribution)));
        inspectPathValue(diagnostic, bounce, contribution, PATH_FAILURE_CONTRIBUTION);
        if(diagnostic.terminationReason == PATH_TERMINATION_NON_FINITE) {
            return false;
        }
        radiance += contribution;
        inspectPathValue(diagnostic, bounce, radiance, PATH_FAILURE_RADIANCE);
        return diagnostic.terminationReason != PATH_TERMINATION_NON_FINITE;
    }

    vec3 materialIdDebugColor(float materialIndex) {
        float id = materialIndex + 1.0;
        return fract(vec3(id * 0.37, id * 0.61, id * 0.83));
    }

    vec3 renderDebugHit(
        RayHit hit,
        vec3 materialBase,
        float materialRoughness,
        float materialMetallic,
        vec3 materialEmissive
    ) {
        if(debugMode == 1) {
            return hit.material.baseColor;
        }
        if(debugMode == 2) {
            return vec3(hit.uv, 0.0);
        }
        if(debugMode == 3) {
            return vec3(fract(hit.uv), 0.0);
        }
        if(debugMode == 4) {
            float checker = mod(floor(hit.uv.x * 20.0) + floor(hit.uv.y * 20.0), 2.0);
            return vec3(checker);
        }
        if(debugMode == 5) {
            return materialIdDebugColor(hit.materialIndex);
        }
        if(debugMode == 6) {
            return materialBase;
        }
        if(debugMode == 7) {
            return vec3(materialRoughness);
        }
        if(debugMode == 8) {
            return vec3(materialMetallic);
        }
        if(debugMode == 9) {
            return materialEmissive;
        }

        vec3 viewDirection = -hit.rayDirec;
        vec3 surfaceGeometricNormal = hit.geometricNormal;

        if(debugMode == 10) {
            float facing = abs(dot(surfaceGeometricNormal, viewDirection));
            return materialBase * max(facing, 0.15);
        }
        if(debugMode == 11) {
            return surfaceGeometricNormal * 0.5 + 0.5;
        }
        if(debugMode == 12) {
            // FlightHelmet's HoseMat is material 0 in the source glTF and
            // remains first under the current SceneGenerator traversal order.
            return hit.materialIndex < 0.5 ? vec3(1.0, 0.1, 0.1) : vec3(0.02);
        }
        if(debugMode == 13) {
            float normalizedDistance = clamp(hit.distance / 2.0, 0.0, 1.0);
            return vec3(normalizedDistance);
        }

        return materialBase;
    }

    // Next event estimation at a non-delta vertex. Only the opaque part of
    // the material, (1 - dielectric lobe weight) * f, can connect to a
    // light, because the dielectric lobes are delta. A rect light sample
    // carries the power heuristic weight that gatherRectLightEmission
    // complements for BSDF samples; delta lights are only reachable here.
    vec3 SampleDirectLighting(RayHit hit, vec3 viewDirection, vec3 surfaceNormal, vec3 tangent, vec3 bitangent) {
        float opaqueWeight = 1.0 - dielectricLobeWeight(hit.material);
        if(opaqueWeight <= 0.0) {
            return vec3(0.0);
        }
        LightSample lightSample = SampleSceneLight(hit.position);
        if(!lightSample.valid) {
            return vec3(0.0);
        }
        vec3 lightDirection = lightSample.direction;
        float cosine = dot(lightDirection, surfaceNormal);
        if(cosine <= 0.0 || dot(lightDirection, hit.geometricNormal) <= 0.0) {
            return vec3(0.0);
        }
        vec3 bsdf = opaqueWeight * BSDFEvaluate(viewDirection, surfaceNormal, lightDirection, tangent, bitangent, hit.material);
        if(maxComponent(bsdf) <= 0.0) {
            return vec3(0.0);
        }

        float misWeight = 1.0;
        if((lightSample.flags & LIGHT_EVENT_AREA) != uint(0)) {
            float bsdfPdf = opaqueWeight * BSDFPDF(viewDirection, surfaceNormal, lightDirection, hit.material);
            misWeight = powerHeuristic(lightSample.pdf, bsdfPdf);
        }
        // Stopping just short of the sampled point keeps geometry that
        // touches a rect light from shadowing it.
        vec3 visibility = traceShadow(
            spawnRayOrigin(hit.position, hit.geometricNormal, lightDirection),
            lightDirection,
            lightSample.distance * (1.0 - 1e-4),
            true
        );
        return bsdf * cosine * lightSample.radiance * visibility * misWeight / lightSample.pdf;
    }

    vec3 pathTrace(out PathDiagnostic diagnostic) {
        Ray ray = createCameraRay();
        vec3 radiance = vec3(0.0);
        vec3 throughput = vec3(1.0);
        diagnostic = createPathDiagnostic();
        pathWavelength = 0.0;

        // Which technique owns a rect light hit (see
        // docs/decisions/2026-12-03-analytic-lights-and-caustics.md).
        // Thin-walled transmissions keep the direction, so they leave this
        // state alone, like alpha-blended layers do.
        LightPathState lightState = createLightPathState();
        // A non-delta vertex exists, and it was reached from the camera
        // without any scattering or delta event in between.
        bool hasVertex = false;
        bool vertexSeenByCamera = false;
        bool cameraTransparent = true;

        if(!isFiniteVec3(ray.origin) || !isFiniteVec3(ray.direction)) {
            recordPathFailure(diagnostic, 0, PATH_FAILURE_RAY);
            diagnostic.terminationReason = PATH_TERMINATION_NON_FINITE;
            return radiance;
        }

        // maxBounce is the number of scattering events. The extra terminal
        // intersection records environment or emissive radiance after the last event.
        for(int depth = 0; depth <= MAX_BOUNCES; depth++) {
            if(depth > maxBounce) {
                break;
            }
            setRandomBounce(uint(depth));
            diagnostic.pathLength = depth + 1;

            vec3 surfaceFilter = vec3(1.0);
            vec3 lightEmission = vec3(0.0);
            RayHit hit = traceSurfaces(ray, surfaceFilter, lightCount > 0, lightState, lightEmission);
            if(maxComponent(lightEmission) > 0.0 && !addContribution(diagnostic, depth, radiance, throughput * lightEmission)) {
                break;
            }
            throughput *= surfaceFilter;
            inspectPathValue(diagnostic, depth, throughput, PATH_FAILURE_THROUGHPUT);
            if(diagnostic.terminationReason == PATH_TERMINATION_NON_FINITE) {
                break;
            }

            if(!hit.isHit) {
                LightSample environmentLight = EvaluateEnvironmentLight(ray);
                if(!addContribution(diagnostic, depth, radiance, throughput * environmentLight.radiance)) {
                    break;
                }
                diagnostic.terminationReason = diagnostic.terminationReason == PATH_TERMINATION_NONE
                    ? PATH_TERMINATION_ENVIRONMENT
                    : diagnostic.terminationReason;
                break;
            }

            if(
                !isFiniteFloat(hit.distance) ||
                !isFiniteVec3(hit.position) ||
                !isFiniteVec3(hit.normal) ||
                !isFiniteVec3(hit.geometricNormal) ||
                !isFiniteVec2(hit.uv)
            ) {
                recordPathFailure(diagnostic, depth, PATH_FAILURE_SURFACE);
                diagnostic.terminationReason = PATH_TERMINATION_NON_FINITE;
                break;
            }

            // Beer-Lambert absorption along the segment that just crossed a
            // solid dielectric. A back-face hit means the ray is leaving the
            // medium of the surface it hit, so that material owns the segment.
            // Media do not nest: an object inside glass is not tracked.
            if(hit.isInside && hit.material.transmission > 0.0 && hit.material.thickness > 0.0) {
                throughput *= exp(-hit.material.absorption * hit.distance);
            }

            if(debugMode != 0) {
                return renderDebugHit(
                    hit,
                    hit.material.baseColor,
                    hit.material.roughness,
                    hit.material.metallic,
                    hit.material.emissive
                );
            }

            if(!addContribution(diagnostic, depth, radiance, throughput * EvaluateSurfaceEmission(hit))) {
                break;
            }
            if(depth >= maxBounce) {
                diagnostic.terminationReason = PATH_TERMINATION_MAX_DEPTH;
                break;
            }

            vec3 viewDirection = -hit.rayDirec;
            vec3 surfaceGeometricNormal = hit.geometricNormal;
            vec3 surfaceNormal = hit.normal;
            vec3 tangent = hit.tangent;
            vec3 bitangent = hit.bitangent;

            // Thin double-sided geometry is more stable when the sampling hemisphere
            // is anchored to the geometric normal instead of the perturbed normal map.
            if(hit.material.doubleSided > 0.5) {
                surfaceNormal = surfaceGeometricNormal;
                getTangent(surfaceNormal, tangent, bitangent);
            }

            if(lightCount > 0) {
                vec3 directLight = SampleDirectLighting(hit, viewDirection, surfaceNormal, tangent, bitangent);
                if(!addContribution(diagnostic, depth, radiance, throughput * directLight)) {
                    break;
                }
            }

            BSDFSample bsdfSample = SampleBSDF(
                viewDirection,
                surfaceNormal,
                tangent,
                bitangent,
                hit.material,
                hit.isInside
            );
            diagnostic.lastBsdfEvent = bsdfSample.flags;
            diagnostic.lastSamplePdf = bsdfSample.pdf;
            if(
                !isFiniteVec3(bsdfSample.direction) ||
                !isFiniteVec3(bsdfSample.weight)
            ) {
                recordPathFailure(diagnostic, depth, PATH_FAILURE_BSDF);
                diagnostic.terminationReason = PATH_TERMINATION_NON_FINITE;
                break;
            }
            if(!isFiniteFloat(bsdfSample.pdf)) {
                recordPathFailure(diagnostic, depth, PATH_FAILURE_PDF);
                diagnostic.terminationReason = PATH_TERMINATION_NON_FINITE;
                break;
            }
            // A reflection must leave above the geometric surface and a
            // transmission below it; a shading normal can bend either one to
            // the wrong side, which stays a zero-contribution null event.
            bool transmitted = (bsdfSample.flags & BSDF_EVENT_TRANSMISSION) != uint(0);
            float exitCosine = dot(bsdfSample.direction, surfaceGeometricNormal);
            if(!bsdfSample.valid || (transmitted ? exitCosine >= 0.0 : exitCosine <= 0.0)) {
                diagnostic.terminationReason = PATH_TERMINATION_INVALID_BSDF;
                break;
            }
            throughput *= bsdfSample.weight;
            inspectPathValue(diagnostic, depth, throughput, PATH_FAILURE_THROUGHPUT);
            if(diagnostic.terminationReason == PATH_TERMINATION_NON_FINITE) {
                break;
            }

            // A BSDF-sampled rect light hit after a non-delta vertex is MIS
            // weighted against light sampling from that vertex. After a true
            // delta event no light sample could have produced the path, so it
            // counts fully, unless the caustic pass owns it: light, delta
            // events, then a vertex the camera sees directly.
            bool deltaEvent = (bsdfSample.flags & BSDF_EVENT_DELTA) != uint(0);
            bool thinTransmission = deltaEvent && transmitted && hit.material.thickness <= 0.0;
            if(!deltaEvent) {
                vertexSeenByCamera = cameraTransparent;
                hasVertex = true;
                cameraTransparent = false;
                lightState = LightPathState(hit.position, bsdfSample.pdf, LIGHT_HIT_MIS);
            } else if(!thinTransmission) {
                cameraTransparent = false;
                lightState.mode = causticPass != 0 && hasVertex && vertexSeenByCamera ? LIGHT_HIT_SKIP : LIGHT_HIT_FULL;
            }

            float maxThroughput = maxComponent(throughput);
            diagnostic.maxThroughput = max(diagnostic.maxThroughput, maxThroughput);
            if(maxThroughput <= 0.0) {
                diagnostic.terminationReason = PATH_TERMINATION_ZERO_THROUGHPUT;
                break;
            }

            if(depth >= RUSSIAN_ROULETTE_START_DEPTH) {
                beginRandomDomain(RNG_DOMAIN_RUSSIAN_ROULETTE);
                float survivalProb = min(maxThroughput, 0.95);
                if(rand() >= survivalProb) {
                    diagnostic.terminationReason = PATH_TERMINATION_RUSSIAN_ROULETTE;
                    break;
                }
                throughput /= survivalProb;
                diagnostic.maxThroughput = max(diagnostic.maxThroughput, maxComponent(throughput));
                inspectPathValue(diagnostic, depth, throughput, PATH_FAILURE_THROUGHPUT);
                if(diagnostic.terminationReason == PATH_TERMINATION_NON_FINITE) {
                    break;
                }
            }

            ray.origin = spawnRayOrigin(hit.position, surfaceGeometricNormal, bsdfSample.direction);
            ray.direction = bsdfSample.direction;
        }

        return radiance;
    }

    vec4 encodeDiagnosticSummary(PathDiagnostic diagnostic) {
        return vec4(
            float(diagnostic.pathLength),
            float(diagnostic.terminationReason),
            float(diagnostic.lastBsdfEvent),
            float(diagnostic.firstFailureBounce)
        );
    }

    vec4 encodeDiagnosticMetrics(PathDiagnostic diagnostic) {
        return vec4(
            diagnostic.lastSamplePdf,
            diagnostic.maxThroughput,
            diagnostic.maxContribution,
            float(diagnostic.failureFlags)
        );
    }
    
    void main(void) {
    
        seed = updateSeed(uvec2(ivec2(gl_FragCoord.xy)), samples);
        
        PathDiagnostic diagnostic;
        vec3 sampleRadiance = pathTrace(diagnostic);
        if(diagnosticOutput == 1) {
            pc_fragColor = encodeDiagnosticSummary(diagnostic);
            return;
        }
        if(diagnosticOutput == 2) {
            pc_fragColor = encodeDiagnosticMetrics(diagnostic);
            return;
        }
        vec3 accumulatedRadiance = texelFetch(outTexture, ivec2(gl_FragCoord.xy), 0).rgb;
        float accumulationWeight = 1.0 / (1.0 + samples);
        pc_fragColor = vec4(mix(accumulatedRadiance, sampleRadiance, accumulationWeight), 1.0);
    }
`

export { Common };
