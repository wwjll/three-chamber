import { lightTypes } from '../Lights.js'

const Light = /* glsl */`
    #define LIGHT_EVENT_ENVIRONMENT uint(1)
    #define LIGHT_EVENT_SURFACE uint(2)
    #define LIGHT_EVENT_DELTA uint(4)
    #define LIGHT_EVENT_AREA uint(8)

    #define LIGHT_TYPE_POINT ${lightTypes.point}
    #define LIGHT_TYPE_SPOT ${lightTypes.spot}
    #define LIGHT_TYPE_DIRECTIONAL ${lightTypes.directional}
    #define LIGHT_TYPE_RECT ${lightTypes.rect}

    #define LIGHT_HIT_FULL 0
    #define LIGHT_HIT_MIS 1
    #define LIGHT_HIT_SKIP 2

    LightSample EvaluateEnvironmentLight(Ray ray) {
        vec3 radiance = texture(hdrTexture, directionToEnvUV(ray.direction)).rgb;
        return LightSample(
            ray.direction,
            radiance,
            INFINITY,
            0.0,
            LIGHT_EVENT_ENVIRONMENT,
            true
        );
    }

    vec3 EvaluateSurfaceEmission(RayHit hit) {
        return hit.material.emissive;
    }

    float powerHeuristic(float pdf, float otherPdf) {
        float squared = pdf * pdf;
        return squared / (squared + otherPdf * otherPdf);
    }

    // three.js spot cone: smoothstep from the outer to the inner cosine. The
    // explicit ends keep a zero penumbra, where both cosines are equal, defined.
    float spotAttenuation(SceneLight light, vec3 emittedDirection) {
        float cosine = dot(light.direction, emittedDirection);
        if(cosine >= light.cosInner) {
            return 1.0;
        }
        if(cosine <= light.cosOuter) {
            return 0.0;
        }
        return smoothstep(light.cosOuter, light.cosInner, cosine);
    }

    // Solid-angle PDF of light sampling a rect light point seen at distance
    // with cosLight between the light normal and the direction back to the
    // shaded point, including the uniform light selection.
    float rectLightPdf(SceneLight light, float distance, float cosLight) {
        return distance * distance / (light.area * cosLight * float(lightCount));
    }

    // Distance to the front face of a rect light, or -1. The light is an
    // emitting sheet that does not block rays, and its back is invisible.
    float intersectRectLight(SceneLight light, Ray ray) {
        float facing = dot(ray.direction, light.direction);
        if(facing >= 0.0) {
            return -1.0;
        }
        float distance = dot(light.position - ray.origin, light.direction) / facing;
        if(distance <= 0.0) {
            return -1.0;
        }
        vec3 offset = ray.origin + distance * ray.direction - light.position;
        float u = dot(offset, light.halfWidth) / dot(light.halfWidth, light.halfWidth);
        float v = dot(offset, light.halfHeight) / dot(light.halfHeight, light.halfHeight);
        return abs(u) <= 1.0 && abs(v) <= 1.0 ? distance : -1.0;
    }

    // Radiance of every rect light that a camera path segment crosses before
    // maxDistance, weighted by how the path state counts it. In MIS mode the
    // BSDF-sampled direction left state.misOrigin with state.bsdfPdf, and the
    // weight balances it against light sampling the same point.
    vec3 gatherRectLightEmission(Ray ray, float maxDistance, LightPathState state) {
        vec3 radiance = vec3(0.0);
        if(state.mode == LIGHT_HIT_SKIP) {
            return radiance;
        }
        for(int index = 0; index < MAX_LIGHTS; ++index) {
            if(index >= lightCount) {
                break;
            }
            SceneLight light = getSceneLight(index);
            if(light.type != LIGHT_TYPE_RECT) {
                continue;
            }
            float distance = intersectRectLight(light, ray);
            if(distance < 0.0 || distance >= maxDistance) {
                continue;
            }
            float weight = 1.0;
            if(state.mode == LIGHT_HIT_MIS) {
                vec3 lightPoint = ray.origin + distance * ray.direction;
                float cosLight = -dot(ray.direction, light.direction);
                float lightPdf = rectLightPdf(light, length(lightPoint - state.misOrigin), cosLight);
                weight = powerHeuristic(state.bsdfPdf, lightPdf);
            }
            radiance += weight * light.radiance;
        }
        return radiance;
    }

    // Picks one light uniformly and samples a direction toward it for next
    // event estimation. Delta lights report the selection probability as
    // their PDF; rect lights report a solid-angle PDF.
    LightSample SampleSceneLight(vec3 position) {
        LightSample invalid = LightSample(vec3(0.0), vec3(0.0), 0.0, 0.0, uint(0), false);
        beginRandomDomain(RNG_DOMAIN_LIGHT_SELECT);
        int index = min(int(rand() * float(lightCount)), lightCount - 1);
        float selectionPdf = 1.0 / float(lightCount);
        SceneLight light = getSceneLight(index);

        if(light.type == LIGHT_TYPE_DIRECTIONAL) {
            return LightSample(-light.direction, light.radiance, INFINITY, selectionPdf, LIGHT_EVENT_DELTA, true);
        }

        if(light.type == LIGHT_TYPE_RECT) {
            beginRandomDomain(RNG_DOMAIN_LIGHT_SAMPLE);
            vec3 lightPoint = light.position
                + (2.0 * rand() - 1.0) * light.halfWidth
                + (2.0 * rand() - 1.0) * light.halfHeight;
            vec3 toLight = lightPoint - position;
            float distance = length(toLight);
            vec3 direction = toLight / distance;
            float cosLight = -dot(direction, light.direction);
            if(cosLight <= EPSILON) {
                return invalid;
            }
            return LightSample(direction, light.radiance, distance, rectLightPdf(light, distance, cosLight), LIGHT_EVENT_AREA, true);
        }

        vec3 toLight = light.position - position;
        float distanceSquared = dot(toLight, toLight);
        float distance = sqrt(distanceSquared);
        vec3 direction = toLight / distance;
        vec3 intensity = light.radiance;
        if(light.type == LIGHT_TYPE_SPOT) {
            intensity *= spotAttenuation(light, -direction);
        }
        return LightSample(direction, intensity / distanceSquared, distance, selectionPdf, LIGHT_EVENT_DELTA, true);
    }

    // Starts a caustic photon at a uniformly chosen light. power is the flux
    // the photon stands for (emitted radiance or intensity over the joint
    // sampling PDF), before dividing by the photon count.
    Ray EmitPhoton(out vec3 power) {
        beginRandomDomain(RNG_DOMAIN_PHOTON);
        int index = min(int(rand() * float(lightCount)), lightCount - 1);
        float u1 = rand();
        float u2 = rand();
        float u3 = rand();
        float u4 = rand();
        SceneLight light = getSceneLight(index);
        float lights = float(lightCount);
        vec3 tangent;
        vec3 bitangent;

        if(light.type == LIGHT_TYPE_DIRECTIONAL) {
            // A disc perpendicular to the light covers the scene's bounding
            // sphere, so every lit point can be reached.
            getTangent(light.direction, tangent, bitangent);
            float radius = sceneBoundsRadius * sqrt(u1);
            float phi = TWO_PI * u2;
            vec3 origin = sceneBoundsCenter
                + radius * (cos(phi) * tangent + sin(phi) * bitangent)
                - 2.0 * sceneBoundsRadius * light.direction;
            power = light.radiance * PI * sceneBoundsRadius * sceneBoundsRadius * lights;
            return Ray(origin, light.direction);
        }

        if(light.type == LIGHT_TYPE_RECT) {
            vec3 origin = light.position + (2.0 * u1 - 1.0) * light.halfWidth + (2.0 * u2 - 1.0) * light.halfHeight;
            getTangent(light.direction, tangent, bitangent);
            float radius = sqrt(u3);
            float phi = TWO_PI * u4;
            vec3 direction = normalize(
                radius * cos(phi) * tangent
                + radius * sin(phi) * bitangent
                + sqrt(max(0.0, 1.0 - u3)) * light.direction
            );
            // Uniform area and cosine-weighted direction: L cos / (cos / (pi A)).
            power = light.radiance * light.area * PI * lights;
            return Ray(origin, direction);
        }

        if(light.type == LIGHT_TYPE_SPOT) {
            getTangent(light.direction, tangent, bitangent);
            float cosTheta = 1.0 - u1 * (1.0 - light.cosOuter);
            float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
            float phi = TWO_PI * u2;
            vec3 direction = normalize(
                sinTheta * cos(phi) * tangent + sinTheta * sin(phi) * bitangent + cosTheta * light.direction
            );
            float coneSolidAngle = TWO_PI * (1.0 - light.cosOuter);
            power = light.radiance * spotAttenuation(light, direction) * coneSolidAngle * lights;
            return Ray(light.position, direction);
        }

        float cosTheta = 1.0 - 2.0 * u1;
        float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
        float phi = TWO_PI * u2;
        power = light.radiance * 4.0 * PI * lights;
        return Ray(light.position, vec3(sinTheta * cos(phi), sinTheta * sin(phi), cosTheta));
    }
`

export { Light };
