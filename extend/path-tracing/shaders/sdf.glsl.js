// Optional signed distance surface traced next to the BVH triangles. The
// caller's GLSL defines `float sdfMap(vec3 p)`, a signed distance bound
// (negative inside), and `vec3 sdfAlbedo(vec3 p)`, which tints sdfColor at a
// surface point. Hits carry materialIndex -1 and an opaque material built
// from the sdf* uniforms, so the material texture is never read for them.
// Uniforms must match createSdfUniforms() in Sdf.js.
const Sdf = (glsl) => /* glsl */`
    #define PATH_TRACING_SDF
    #define SDF_MAX_STEPS 256

    uniform vec3 sdfBoundsCenter;
    uniform float sdfBoundsRadius;
    uniform vec3 sdfCameraPosition;
    uniform float sdfPixelAngle;
    uniform float sdfMinHit;
    uniform int sdfMaxSteps;
    uniform float sdfStepFactor;
    uniform vec3 sdfColor;
    uniform float sdfRoughness;
    uniform float sdfMetallic;
    uniform vec3 sdfEmissive;

    ${glsl}

    // Half the camera pixel footprint at p: finer detail is invisible, and
    // a tighter band only costs steps near the surface.
    float sdfHitTolerance(vec3 p) {
        return max(sdfMinHit, 0.5 * sdfPixelAngle * distance(p, sdfCameraPosition));
    }

    // Tetrahedral differences: four map calls instead of six.
    vec3 sdfNormal(vec3 p, float h) {
        const vec2 k = vec2(1.0, -1.0);
        return normalize(
            k.xyy * sdfMap(p + k.xyy * h) +
            k.yyx * sdfMap(p + k.yyx * h) +
            k.yxy * sdfMap(p + k.yxy * h) +
            k.xxx * sdfMap(p + k.xxx * h)
        );
    }

    Material sdfSurfaceMaterial(vec3 p) {
        Material material = DebugAlbedo();
        material.baseColor = sdfColor * sdfAlbedo(p);
        material.roughness = clamp(sdfRoughness, 0.02, 1.0);
        material.metallic = clamp(sdfMetallic, 0.0, 1.0);
        material.emissive = sdfEmissive;
        return material;
    }

    // Sphere-traces the part of the ray inside the bounding sphere and in
    // front of the closest hit so far. Stepping by |d| also finds the
    // surface from inside, which only happens through numerical error.
    void hitSdf(Ray ray, inout RayHit hit) {
        vec3 offset = ray.origin - sdfBoundsCenter;
        float halfB = dot(offset, ray.direction);
        float discriminant = halfB * halfB - dot(offset, offset) + sdfBoundsRadius * sdfBoundsRadius;
        if(discriminant <= 0.0) {
            return;
        }
        float root = sqrt(discriminant);
        float t = max(-halfB - root, 0.0);
        float tMax = min(-halfB + root, hit.distance);

        for(int marchStep = 0; marchStep < SDF_MAX_STEPS; marchStep++) {
            if(marchStep >= sdfMaxSteps || t > tMax) {
                return;
            }
            vec3 p = ray.origin + ray.direction * t;
            float d = sdfMap(p);
            float tolerance = sdfHitTolerance(p);
            if(abs(d) < tolerance) {
                vec3 normal = sdfNormal(p, tolerance);
                bool inside = dot(normal, ray.direction) > 0.0;
                vec3 facingNormal = inside ? -normal : normal;
                hit.isHit = true;
                hit.isInside = inside;
                hit.distance = t;
                // Lift the point out of the hit band so rays leaving it do
                // not stop on the same surface at their first step.
                hit.position = p + facingNormal * 2.0 * tolerance;
                hit.normal = facingNormal;
                hit.geometricNormal = facingNormal;
                getTangent(facingNormal, hit.tangent, hit.bitangent);
                hit.uv = vec2(0.0);
                hit.materialIndex = -1.0;
                hit.rayDirec = ray.direction;
                if(materialPreset == 0) {
                    hit.material = sdfSurfaceMaterial(p);
                }
                return;
            }
            t += abs(d) * sdfStepFactor;
        }
    }
`

export { Sdf };
