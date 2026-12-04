import { ChunkActivity } from './ChunkActivity.js';

const BACKGROUND = 'rgba(12, 15, 20, 0.78)';
const GRID = 'rgba(255, 255, 255, 0.07)';
const LOADED_FILL = 'rgba(142, 215, 255, 0.09)';
const LOADED_EDGE = 'rgba(142, 215, 255, 0.22)';
const FOCUS_FILL = 'rgba(142, 215, 255, 0.16)';
const LOAD_RING = 'rgba(142, 215, 255, 0.85)';
const KEEP_RING = 'rgba(255, 255, 255, 0.4)';
const LOAD_RGB = '90, 220, 130';
const UNLOAD_RGB = '255, 96, 84';
const TEXT = '#e6edf3';
const MUTED = 'rgba(230, 237, 243, 0.55)';
const ORIGIN = '#ffc857';
// Height of the caption strip under the map, in CSS pixels.
const CAPTION_HEIGHT = 16;
// Distance in CSS pixels from the map border to the off-screen origin arrow.
const EDGE_INSET = 9;

/**
 * A top-down 2D map of a RoamingWorld for watching chunks load and unload.
 *
 * The map is centred on the focus position with +x to the right and +z down,
 * which matches a camera that looks toward -z. It shows every loaded chunk
 * and its boxes, the load square (solid) and the unload square (dashed)
 * around the focus chunk, and flashes chunks green when they load and red
 * when they unload. The view spans the unload square plus one chunk on each
 * side, so unloads stay visible. The world origin is marked with a cross, or
 * with an arrow and its distance on the border once it is out of view.
 *
 * A caption strip under the map shows the focus chunk, the loaded count, and
 * the running load and unload totals. Add `canvas` to the page, then call
 * `update(time, overlay)` every frame.
 */
export class RoamingMinimap {
    constructor(world, { size = 200, lifetime = 1.5 } = {}) {
        this.world = world;
        this.activity = new ChunkActivity(world, { lifetime });
        this.canvas = document.createElement('canvas');
        this.context = this.canvas.getContext('2d');
        this.setSize(size);
    }

    /** Sets the CSS width of the square map in pixels; the backing store follows the device pixel ratio. */
    setSize(size) {
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        this.size = size;
        this.ratio = ratio;
        this.canvas.width = Math.round(size * ratio);
        this.canvas.height = Math.round((size + CAPTION_HEIGHT) * ratio);
        this.canvas.style.width = `${size}px`;
        this.canvas.style.height = `${size + CAPTION_HEIGHT}px`;
    }

    /**
     * Records chunk changes and redraws.
     *
     * @param {number} time Seconds, from any monotonic clock.
     * @param {object} overlay
     * @param {number} overlay.x Focus x, usually the walker's position.
     * @param {number} overlay.z Focus z.
     * @param {number[]} [overlay.heading] Optional xz direction of travel.
     * @param {number[]} [overlay.view] Optional xz direction the camera looks along.
     * @param {number[]} [overlay.goal] Optional xz goal point.
     */
    update(time, { x, z, heading = null, view = null, goal = null }) {
        this.activity.update(time);
        if (this.canvas.hidden) {
            return;
        }
        const { context, world, size } = this;
        const { chunkSize, loadRadius, unloadMargin } = world;
        const keepRadius = loadRadius + unloadMargin;
        const half = (keepRadius + 1) * chunkSize;
        const scale = size / (2 * half);
        const center = size / 2;
        const toX = (worldX) => center + (worldX - x) * scale;
        const toY = (worldZ) => center + (worldZ - z) * scale;
        const fillRect = (minX, minZ, maxX, maxZ, inset = 0) => {
            const left = toX(minX) + inset;
            const top = toY(minZ) + inset;
            context.fillRect(left, top, Math.max(toX(maxX) - inset - left, 1), Math.max(toY(maxZ) - inset - top, 1));
        };
        const strokeSquare = (focusX, focusZ, radius) => {
            const left = toX((focusX - radius) * chunkSize);
            const top = toY((focusZ - radius) * chunkSize);
            const width = (2 * radius + 1) * chunkSize * scale;
            context.strokeRect(left, top, width, width);
        };

        context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        context.clearRect(0, 0, size, size + CAPTION_HEIGHT);
        context.fillStyle = BACKGROUND;
        context.fillRect(0, 0, size, size + CAPTION_HEIGHT);

        context.save();
        context.beginPath();
        context.rect(0, 0, size, size);
        context.clip();

        // Chunk borders across the whole view, loaded or not.
        context.strokeStyle = GRID;
        context.lineWidth = 1;
        context.beginPath();
        for (let line = Math.floor((x - half) / chunkSize); line <= Math.ceil((x + half) / chunkSize); line++) {
            const px = Math.round(toX(line * chunkSize)) + 0.5;
            context.moveTo(px, 0);
            context.lineTo(px, size);
        }
        for (let line = Math.floor((z - half) / chunkSize); line <= Math.ceil((z + half) / chunkSize); line++) {
            const py = Math.round(toY(line * chunkSize)) + 0.5;
            context.moveTo(0, py);
            context.lineTo(size, py);
        }
        context.stroke();

        // Loaded chunks, the focus chunk a little brighter, then their boxes.
        for (const chunk of world.chunks.values()) {
            const isFocus = chunk.chunkX === world.focusX && chunk.chunkZ === world.focusZ;
            context.fillStyle = isFocus ? FOCUS_FILL : LOADED_FILL;
            fillRect(chunk.minX, chunk.minZ, chunk.maxX, chunk.maxZ, 1);
            context.strokeStyle = LOADED_EDGE;
            context.strokeRect(toX(chunk.minX) + 1.5, toY(chunk.minZ) + 1.5, chunkSize * scale - 3, chunkSize * scale - 3);
        }
        for (const chunk of world.chunks.values()) {
            for (const { min, max, color } of chunk.boxes) {
                // Taller boxes read brighter, so walls and landings stand out from low blocks.
                context.globalAlpha = Math.min(0.35 + max[1] * 0.12, 1);
                context.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
                fillRect(min[0], min[2], max[0], max[2]);
            }
        }
        context.globalAlpha = 1;

        // Load and unload flashes fade out over the activity lifetime.
        for (const event of this.activity.events) {
            const fade = 1 - this.activity.progress(event, time);
            const rgb = event.type === 'load' ? LOAD_RGB : UNLOAD_RGB;
            context.fillStyle = `rgba(${rgb}, ${0.45 * fade})`;
            fillRect(event.minX, event.minZ, event.maxX, event.maxZ, 1);
            context.strokeStyle = `rgba(${rgb}, ${0.9 * fade})`;
            context.strokeRect(toX(event.minX) + 1.5, toY(event.minZ) + 1.5, chunkSize * scale - 3, chunkSize * scale - 3);
        }

        if (Number.isFinite(world.focusX)) {
            context.lineWidth = 1;
            context.strokeStyle = LOAD_RING;
            strokeSquare(world.focusX, world.focusZ, loadRadius);
            context.setLineDash([3, 3]);
            context.strokeStyle = KEEP_RING;
            strokeSquare(world.focusX, world.focusZ, keepRadius);
            context.setLineDash([]);
        }

        if (view) {
            this.drawViewCone(center, view);
        }
        this.drawOrigin(toX(0), toY(0), Math.hypot(x, z));
        if (goal) {
            context.strokeStyle = '#e0262b';
            context.lineWidth = 2;
            context.beginPath();
            context.arc(toX(goal[0]), toY(goal[1]), 3.5, 0, Math.PI * 2);
            context.stroke();
        }
        this.drawWalker(center, heading);
        context.restore();

        context.fillStyle = 'rgba(255, 255, 255, 0.14)';
        context.fillRect(0, size, size, 1);
        context.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        context.textBaseline = 'middle';
        const captionY = size + CAPTION_HEIGHT / 2 + 0.5;
        let captionX = 6;
        const write = (text, color) => {
            context.fillStyle = color;
            context.fillText(text, captionX, captionY);
            captionX += context.measureText(`${text} `).width;
        };
        write(`${world.focusX},${world.focusZ}`, MUTED);
        write(`${world.chunks.size} loaded`, TEXT);
        write(`+${this.activity.loadedTotal}`, `rgb(${LOAD_RGB})`);
        write(`-${this.activity.unloadedTotal}`, `rgb(${UNLOAD_RGB})`);
        context.fillStyle = MUTED;
        context.textAlign = 'right';
        context.fillText(`${Math.round(2 * half)} m`, size - 6, captionY);
        context.textAlign = 'left';
    }

    drawViewCone(center, [viewX, viewZ]) {
        const length = Math.hypot(viewX, viewZ);
        if (length < 1e-6) {
            return;
        }
        const { context, size } = this;
        const angle = Math.atan2(viewZ, viewX);
        const gradient = context.createRadialGradient(center, center, 0, center, center, size * 0.3);
        gradient.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
        context.fillStyle = gradient;
        context.beginPath();
        context.moveTo(center, center);
        context.arc(center, center, size * 0.3, angle - 0.5, angle + 0.5);
        context.closePath();
        context.fill();
    }

    drawOrigin(originX, originY, distance) {
        const { context, size } = this;
        const center = size / 2;
        context.font = '9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        context.fillStyle = ORIGIN;
        context.strokeStyle = ORIGIN;
        context.lineWidth = 1.5;
        if (originX >= EDGE_INSET && originX <= size - EDGE_INSET && originY >= EDGE_INSET && originY <= size - EDGE_INSET) {
            context.beginPath();
            context.moveTo(originX - 5, originY);
            context.lineTo(originX + 5, originY);
            context.moveTo(originX, originY - 5);
            context.lineTo(originX, originY + 5);
            context.stroke();
            return;
        }
        // Clamp the direction toward the origin to the inset border and point an arrow along it.
        const dx = originX - center;
        const dy = originY - center;
        const reach = center - EDGE_INSET;
        const scale = reach / Math.max(Math.abs(dx), Math.abs(dy));
        const tipX = center + dx * scale;
        const tipY = center + dy * scale;
        const angle = Math.atan2(dy, dx);
        context.beginPath();
        context.moveTo(tipX + Math.cos(angle) * 5, tipY + Math.sin(angle) * 5);
        context.lineTo(tipX + Math.cos(angle + 2.4) * 5, tipY + Math.sin(angle + 2.4) * 5);
        context.lineTo(tipX + Math.cos(angle - 2.4) * 5, tipY + Math.sin(angle - 2.4) * 5);
        context.closePath();
        context.fill();
        // The label sits inside the arrow: beside it on the left and right borders, below or above it on the
        // top and bottom borders. A dark backing keeps it readable over the boxes.
        const label = `${Math.round(distance)} m`;
        const width = context.measureText(label).width + 4;
        const height = 11;
        let left;
        let top;
        if (Math.abs(dx) >= Math.abs(dy)) {
            left = dx < 0 ? tipX + 8 : tipX - 8 - width;
            top = tipY - height / 2;
        } else {
            left = tipX - width / 2;
            top = dy < 0 ? tipY + 8 : tipY - 8 - height;
        }
        left = Math.min(Math.max(left, 2), size - 2 - width);
        top = Math.min(Math.max(top, 2), size - 2 - height);
        context.fillStyle = BACKGROUND;
        context.fillRect(left, top, width, height);
        context.fillStyle = ORIGIN;
        context.textAlign = 'left';
        context.textBaseline = 'middle';
        context.fillText(label, left + 2, top + height / 2 + 0.5);
    }

    drawWalker(center, heading) {
        const { context } = this;
        if (heading && Math.hypot(heading[0], heading[1]) > 1e-6) {
            const angle = Math.atan2(heading[1], heading[0]);
            context.fillStyle = TEXT;
            context.beginPath();
            context.moveTo(center + Math.cos(angle) * 7, center + Math.sin(angle) * 7);
            context.lineTo(center + Math.cos(angle + 2.5) * 4, center + Math.sin(angle + 2.5) * 4);
            context.lineTo(center + Math.cos(angle - 2.5) * 4, center + Math.sin(angle - 2.5) * 4);
            context.closePath();
            context.fill();
        }
        context.fillStyle = '#0b0a0c';
        context.strokeStyle = TEXT;
        context.lineWidth = 1.5;
        context.beginPath();
        context.arc(center, center, 3, 0, Math.PI * 2);
        context.fill();
        context.stroke();
    }
}
