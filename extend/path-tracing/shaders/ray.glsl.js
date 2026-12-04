const Ray =  /* glsl */`
    RayHit createHit() {
        RayHit hit;
        hit.isHit = false;
        hit.isInside = false;
        hit.distance = INFINITY;
        hit.position = vec3(INFINITY);
        hit.normal = vec3(0.0);
        hit.geometricNormal = vec3(0.0);
        hit.tangent = vec3(1.0, 0.0, 0.0);
        hit.bitangent = vec3(0.0, 1.0, 0.0);
        hit.uv = vec2(0.0);
        hit.materialIndex = 0.0;
        hit.rayDirec = vec3(0.0);
        if (materialPreset == 1) {
            hit.material = Gold();
        } else if (materialPreset == 2) {
            hit.material = Mirror();
        } else {
            hit.material = DebugAlbedo();
        }
        return hit;
    }

`

export { Ray };
