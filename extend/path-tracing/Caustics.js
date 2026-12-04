// Area of one pixel on the image plane at unit distance in front of a
// perspective camera: the plane spans 2 / P[0][0] by 2 / P[1][1]. A pixel
// then subtends a solid angle of about pixelArea * cos^3 of its angle to the
// view axis, which the caustic splat divides by to turn flux into radiance.
function getCameraPixelArea(camera, width, height) {
    if (!camera.isPerspectiveCamera) {
        throw new Error('[PathTracing] The caustic pass supports PerspectiveCamera only.');
    }
    const elements = camera.projectionMatrix.elements;
    return (2 / elements[0]) * (2 / elements[5]) / (width * height);
}

export { getCameraPixelArea };
