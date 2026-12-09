// Surface queries shared by camera paths and caustic photons: material
// resolution, alpha-aware scene tracing, and shadow rays.
const Surface = /* glsl */`
    bool isFiniteFloat(float value) {
        return !isnan(value) && !isinf(value);
    }

    bool isFiniteVec2(vec2 value) {
        return all(not(isnan(value))) && all(not(isinf(value)));
    }

    bool isFiniteVec3(vec3 value) {
        return all(not(isnan(value))) && all(not(isinf(value)));
    }

    float maxComponent(vec3 value) {
        return max(value.r, max(value.g, value.b));
    }

    // A new ray starts on the side of the surface it leaves through, so a
    // refracted ray starts inside the object and a reflected ray outside.
    // Rounding error in the hit position grows with its magnitude, so the
    // offset grows with it instead of staying a fixed world-space distance.
    vec3 spawnRayOrigin(vec3 position, vec3 geometricNormal, vec3 direction) {
        float offset = RAY_OFFSET_EPSILON * (1.0 + maxComponent(abs(position)));
        return position + geometricNormal * (dot(direction, geometricNormal) < 0.0 ? -offset : offset);
    }

    bool hasTextureIndex(float textureIndex) {
        return textureIndex >= 0.0;
    }

    vec4 sampleSceneAlbedoTexture(float textureIndex, vec2 uv) {
        return texture(sceneAlbedoTextureArray, vec3(uv, textureIndex));
    }

    vec4 sampleSceneNormalTexture(float textureIndex, vec2 uv) {
        return texture(sceneNormalTextureArray, vec3(uv, textureIndex));
    }

    vec4 sampleSceneMetallicRoughnessTexture(float textureIndex, vec2 uv) {
        return texture(sceneMetallicRoughnessTextureArray, vec3(uv, textureIndex));
    }

    vec4 sampleSceneEmissiveTexture(float textureIndex, vec2 uv) {
        return texture(sceneEmissiveTextureArray, vec3(uv, textureIndex));
    }

    float dielectricLobeWeight(Material material) {
        return material.transmission * (1.0 - material.metallic);
    }

    Material getSceneSurfaceMaterial(float materialIndex, vec2 uv, out vec3 baseColor, out float alpha) {
        Material sceneMaterial = getSceneMaterial(materialIndex);
        baseColor = sceneMaterial.baseColor;
        alpha = sceneMaterial.alpha;

        if(hasTextureIndex(sceneMaterial.albedoTextureIndex)) {
            vec4 albedoSample = sampleSceneAlbedoTexture(sceneMaterial.albedoTextureIndex, uv);
            baseColor *= albedoSample.rgb;
            alpha *= albedoSample.a;
        }

        return sceneMaterial;
    }

    void applyResolvedSceneMaterial(inout RayHit hit, Material sceneMaterial, vec3 resolvedBaseColor, float resolvedAlpha) {
        hit.material.alpha = resolvedAlpha;
        hit.material.alphaMode = sceneMaterial.alphaMode;
        hit.material.doubleSided = sceneMaterial.doubleSided;
        hit.material.baseColor = resolvedBaseColor;
        hit.material.transmission = sceneMaterial.transmission;
        hit.material.IOR = sceneMaterial.IOR;
        hit.material.thickness = sceneMaterial.thickness;
        hit.material.absorption = sceneMaterial.absorption;
        hit.material.dispersion = sceneMaterial.dispersion;

        hit.material.roughness = clamp(sceneMaterial.roughness, 0.02, 1.0);
        if(hasTextureIndex(sceneMaterial.metallicRoughnessTextureIndex)) {
            hit.material.roughness *= sampleSceneMetallicRoughnessTexture(sceneMaterial.metallicRoughnessTextureIndex, hit.uv).g;
        }
        hit.material.roughness = clamp(hit.material.roughness, 0.02, 1.0);

        hit.material.metallic = clamp(sceneMaterial.metallic, 0.0, 1.0);
        if(hasTextureIndex(sceneMaterial.metallicRoughnessTextureIndex)) {
            hit.material.metallic *= sampleSceneMetallicRoughnessTexture(sceneMaterial.metallicRoughnessTextureIndex, hit.uv).b;
        }
        hit.material.metallic = clamp(hit.material.metallic, 0.0, 1.0);

        hit.material.emissive = sceneMaterial.emissive;
        if(hasTextureIndex(sceneMaterial.emissiveTextureIndex)) {
            hit.material.emissive *= sampleSceneEmissiveTexture(sceneMaterial.emissiveTextureIndex, hit.uv).rgb;
        }

        if(hasTextureIndex(sceneMaterial.normalTextureIndex)) {
            vec3 tangentSpaceNormal = sampleSceneNormalTexture(sceneMaterial.normalTextureIndex, hit.uv).xyz * 2.0 - 1.0;
            tangentSpaceNormal.xy *= sceneMaterial.normalScale;
            tangentSpaceNormal = normalize(tangentSpaceNormal);
            hit.normal = normalize(
                hit.tangent * tangentSpaceNormal.x +
                hit.bitangent * tangentSpaceNormal.y +
                hit.normal * tangentSpaceNormal.z
            );
            if(dot(hit.normal, hit.geometricNormal) < 0.0) {
                hit.normal = -hit.normal;
            }
        }

        if(dot(hit.normal, -hit.rayDirec) < 0.0) {
            hit.normal = -hit.normal;
        }
    }

    LightPathState createLightPathState() {
        return LightPathState(vec3(0.0), 0.0, LIGHT_HIT_FULL);
    }

    // Finds the next surface that scatters, stepping through alpha-masked
    // holes and filtering through alpha-blended layers. With gatherLights,
    // every rect light crossed on the way adds its weighted radiance,
    // filtered by the layers in front of it, to lightEmission.
    RayHit traceSurfaces(
        Ray ray,
        inout vec3 transmissionFilter,
        bool gatherLights,
        LightPathState lightState,
        inout vec3 lightEmission
    ) {
        Ray currentRay;
        currentRay.origin = ray.origin;
        currentRay.direction = ray.direction;

        if(materialPreset != 0) {
            RayHit presetHit = hitScene(currentRay);
            if(gatherLights) {
                lightEmission += gatherRectLightEmission(currentRay, presetHit.distance, lightState);
            }
            return presetHit;
        }

        for(int surfaceStep = 0; surfaceStep < MAX_TRANSPARENT_SURFACE_STEPS; ++surfaceStep) {
            if(surfaceStep >= maxTransparentSteps) {
                break;
            }

            RayHit hit = hitScene(currentRay);
            if(gatherLights) {
                lightEmission += transmissionFilter * gatherRectLightEmission(currentRay, hit.distance, lightState);
            }
            if(!hit.isHit) {
                return hit;
            }
            #ifdef PATH_TRACING_SDF
            // The SDF surface is opaque and already carries its material.
            if(hit.materialIndex < 0.0) {
                return hit;
            }
            #endif

            vec3 surfaceBaseColor = vec3(1.0);
            float surfaceAlpha = 1.0;
            Material sceneMaterial = getSceneSurfaceMaterial(hit.materialIndex, hit.uv, surfaceBaseColor, surfaceAlpha);

            if(sceneMaterial.alphaMode >= 0.5 && sceneMaterial.alphaMode < 1.5 && surfaceAlpha < 0.5) {
                currentRay.origin = spawnRayOrigin(hit.position, hit.geometricNormal, currentRay.direction);
            } else if(sceneMaterial.alphaMode >= 1.5 && surfaceAlpha < 1.0 - EPSILON) {
                transmissionFilter *= mix(vec3(1.0), surfaceBaseColor, clamp(surfaceAlpha, 0.0, 1.0));
                currentRay.origin = spawnRayOrigin(hit.position, hit.geometricNormal, currentRay.direction);
            } else {
                applyResolvedSceneMaterial(hit, sceneMaterial, surfaceBaseColor, surfaceAlpha);
                return hit;
            }
        }

        return createHit();
    }

    RayHit traceScene(Ray ray, inout vec3 transmissionFilter) {
        vec3 unusedEmission = vec3(0.0);
        return traceSurfaces(ray, transmissionFilter, false, createLightPathState(), unusedEmission);
    }

    // Transmittance from origin along direction up to maxDistance. Alpha
    // masks and blends behave as in traceSurfaces. With passThinDielectric a
    // thin-walled dielectric (zero thickness) passes the expected weight of
    // its transmission lobe, dielectricLobeWeight * (1 - F) * baseColor; it
    // keeps the ray's direction, so a shadow ray is a valid sample of it.
    // Solid dielectrics bend light and opaque surfaces block it. Analytic
    // lights never block.
    vec3 traceShadow(vec3 origin, vec3 direction, float maxDistance, bool passThinDielectric) {
        vec3 transmittance = vec3(1.0);
        Ray shadowRay = Ray(origin, direction);
        float remaining = maxDistance;

        for(int surfaceStep = 0; surfaceStep < MAX_TRANSPARENT_SURFACE_STEPS; ++surfaceStep) {
            RayHit hit = hitScene(shadowRay);
            if(!hit.isHit || hit.distance >= remaining) {
                return transmittance;
            }
            if(materialPreset != 0) {
                return vec3(0.0);
            }
            #ifdef PATH_TRACING_SDF
            if(hit.materialIndex < 0.0) {
                return vec3(0.0);
            }
            #endif

            vec3 surfaceBaseColor = vec3(1.0);
            float surfaceAlpha = 1.0;
            Material sceneMaterial = getSceneSurfaceMaterial(hit.materialIndex, hit.uv, surfaceBaseColor, surfaceAlpha);
            float surfaceTransmission = dielectricLobeWeight(sceneMaterial);

            if(sceneMaterial.alphaMode >= 0.5 && sceneMaterial.alphaMode < 1.5 && surfaceAlpha < 0.5) {
                // Masked out: the surface is a hole.
            } else if(sceneMaterial.alphaMode >= 1.5 && surfaceAlpha < 1.0 - EPSILON) {
                transmittance *= mix(vec3(1.0), surfaceBaseColor, clamp(surfaceAlpha, 0.0, 1.0));
            } else if(passThinDielectric && sceneMaterial.thickness <= 0.0 && surfaceTransmission > 0.0) {
                float cosTheta = clamp(abs(dot(direction, hit.normal)), 0.0, 1.0);
                float reflectance = FresnelDielectric(cosTheta, 1.0 / sceneMaterial.IOR);
                transmittance *= surfaceTransmission * (1.0 - reflectance) * surfaceBaseColor;
            } else {
                return vec3(0.0);
            }

            remaining -= hit.distance;
            shadowRay.origin = spawnRayOrigin(hit.position, hit.geometricNormal, direction);
        }

        return vec3(0.0);
    }
`

export { Surface };
