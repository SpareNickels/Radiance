// waterfall.js — spectrum + waterfall renderer
//
// Key design points:
//   • DPR-aware: internal canvas buffers match physical pixels, CSS size stays fixed
//   • Bilinear interpolation: smooth bin→pixel mapping in both spectrum and waterfall
//   • Spectrum: tension-spline outline, vertical palette gradient fill
//   • Overlays: registry-based, each is a pure draw function — toggled from Blazor
//   • Separate overlay canvases layered on top so data canvases are never cleared mid-frame

const _instances = {};

// ─────────────────────────────────────────────────────────────────────────────
// init
// ─────────────────────────────────────────────────────────────────────────────

export function init(specId, wfId, rulerId, config, dotNetRef) {
    const specCanvas = document.getElementById(specId);
    const wfCanvas = document.getElementById(wfId);
    const rulerEl = document.getElementById(rulerId);
    if (!specCanvas || !wfCanvas || !rulerEl) return;

    // ── Overlay canvases (positioned absolute on top) ─────────────────────────
    const specOverlay = createOverlayCanvas(specCanvas);
    const wfOverlay = createOverlayCanvas(wfCanvas);

    const spec = specCanvas.getContext('2d');
    const wf = wfCanvas.getContext('2d');
    const specOvl = specOverlay.getContext('2d');
    const wfOvl = wfOverlay.getContext('2d');

    // ── Ring buffer ───────────────────────────────────────────────────────────
    const maxRows = config.historyLines;
    const ringBuf = new Array(maxRows).fill(null); // each entry: Float32Array of raw dBm
    let latestDbm = null;
    let head = 0;
    let rowCount = 0;

    // ── Palette ───────────────────────────────────────────────────────────────
    let palette = buildPalette(config.palette);

    // ── View / zoom ───────────────────────────────────────────────────────────
    let zoomStart = 0.0;
    let zoomEnd = 1.0;

    // ── Interaction state (kept in sync via updateState) ──────────────────────
    let state = {
        centerHz: 0,
        bandwidthHz: 0,
        vfoOffsetHz: 0,
        filterLowHz: 0,
        filterHighHz: 0,
        stepHz: 25000,
        minDbm: config.minDbm,
        maxDbm: config.maxDbm,
        squelchDb: -90,
    };

    // ── Overlay registry ──────────────────────────────────────────────────────
    // Each entry: { drawSpec(ctx,w,h,state,dpr), drawWf(ctx,w,h,state,dpr) }
    // Either draw fn may be null if the overlay only applies to one canvas.
    const overlayRegistry = buildOverlayRegistry();
    let enabledOverlays = new Set(config.enabledOverlays ?? []);

    // ── Hover ─────────────────────────────────────────────────────────────────
    let hoverHz = null;
    let dataDirty = false; // waterfall/spectrum data changed
    let overlayDirty = true;  // overlays always need one initial draw

    let rafId = null;

    // ─────────────────────────────────────────────────────────────────────────
    // DPR-aware resize
    // ─────────────────────────────────────────────────────────────────────────

    function resize() {
        const dpr = window.devicePixelRatio || 1;

        resizeDprCanvas(specCanvas, specCanvas.offsetWidth, specCanvas.offsetHeight, dpr);
        resizeDprCanvas(specOverlay, specCanvas.offsetWidth, specCanvas.offsetHeight, dpr);
        resizeDprCanvas(wfCanvas, wfCanvas.offsetWidth, wfCanvas.offsetHeight, dpr);
        resizeDprCanvas(wfOverlay, wfCanvas.offsetWidth, wfCanvas.offsetHeight, dpr);

        dataDirty = true;
        overlayDirty = true;
    }

    const resizeObs = new ResizeObserver(resize);
    resizeObs.observe(wfCanvas.parentElement);
    resize();

    // ─────────────────────────────────────────────────────────────────────────
    // Coordinate helpers  (operate in physical pixels)
    // ─────────────────────────────────────────────────────────────────────────

    function dpr() { return window.devicePixelRatio || 1; }
    function physW(cvs) { return cvs.width; }  // already physical after resize
    function physH(cvs) { return cvs.height; }

    function viewFracToSpanFrac(vf) {
        return zoomStart + vf * (zoomEnd - zoomStart);
    }

    function xToHz(cssX, cssWidth) {
        const vf = cssX / cssWidth;
        const sf = viewFracToSpanFrac(vf);
        return state.centerHz - state.bandwidthHz / 2 + sf * state.bandwidthHz;
    }

    function hzToPhysX(hz, physWidth) {
        const spanStart = state.centerHz - state.bandwidthHz / 2;
        const sf = (hz - spanStart) / state.bandwidthHz;
        const vf = (sf - zoomStart) / (zoomEnd - zoomStart);
        return vf * physWidth;
    }

    function snapToStep(hz) {
        const step = state.stepHz || 1;
        return Math.round(hz / step) * step;
    }

    // Linear interpolation of dBm array at a fractional bin index
    function lerpDbm(arr, frac) {
        const lo = Math.floor(frac);
        const hi = Math.min(lo + 1, arr.length - 1);
        const t = frac - lo;
        return arr[lo] * (1 - t) + arr[hi] * t;
    }

    function dbmToNorm(dbm) {
        return Math.max(0, Math.min(1, (dbm - state.minDbm) / (state.maxDbm - state.minDbm)));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Push line
    // ─────────────────────────────────────────────────────────────────────────

    function pushLine(dbmValues) {
        const raw = new Float32Array(dbmValues.length);
        for (let i = 0; i < dbmValues.length; i++) raw[i] = dbmValues[i];
        latestDbm = raw;
        ringBuf[head] = raw;   // store raw dBm — pixel mapping happens at render time
        head = (head + 1) % maxRows;
        if (rowCount < maxRows) rowCount++;
        dataDirty = true;
        overlayDirty = true;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // State / palette updates from Blazor
    // ─────────────────────────────────────────────────────────────────────────

    function updateState(newState) {
        // If zoom fractions are provided, apply them
        if (newState.zoomStart !== undefined) zoomStart = newState.zoomStart;
        if (newState.zoomEnd !== undefined) zoomEnd = newState.zoomEnd;
        state = { ...state, ...newState };
        dataDirty = true;
        overlayDirty = true;
    }

    function updatePalette(name, minDbm, maxDbm) {
        state.minDbm = minDbm;
        state.maxDbm = maxDbm;
        palette = buildPalette(name);
        dataDirty = true;
    }

    function setOverlays(names) {
        enabledOverlays = new Set(names);
        overlayDirty = true;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Zoom + interaction
    // ─────────────────────────────────────────────────────────────────────────

    function onWheel(e) {
        e.preventDefault();
        const cssWidth = e.currentTarget.offsetWidth;
        const pivot = e.offsetX / cssWidth;
        const span = zoomEnd - zoomStart;
        const factor = e.deltaY > 0 ? 1.25 : 0.8;
        let newSpan = Math.min(1.0, Math.max(0.02, span * factor));

        const pivotFrac = zoomStart + pivot * span;
        let newStart = pivotFrac - pivot * newSpan;
        let newEnd = newStart + newSpan;
        if (newStart < 0) { newEnd -= newStart; newStart = 0; }
        if (newEnd > 1) { newStart -= (newEnd - 1); newEnd = 1; }
        zoomStart = Math.max(0, newStart);
        zoomEnd = Math.min(1, newEnd);

        dotNetRef.invokeMethodAsync('OnZoomChanged', zoomStart, zoomEnd);
        dataDirty = true;
        overlayDirty = true;
    }

    function onMouseMove(e) {
        const raw = xToHz(e.offsetX, e.currentTarget.offsetWidth);
        hoverHz = snapToStep(raw);
        const physX = hzToPhysX(hoverHz, physW(wfCanvas));
        const pct = physX / physW(wfCanvas) * 100;
        dotNetRef.invokeMethodAsync('OnHoverHz', hoverHz, pct);
        overlayDirty = true;
    }

    function onMouseLeave() {
        hoverHz = null;
        dotNetRef.invokeMethodAsync('OnHoverHz', 0, -1);
        overlayDirty = true;
    }

    function onClick(e) {
        const clickedHz = snapToStep(xToHz(e.offsetX, e.currentTarget.offsetWidth));
        dotNetRef.invokeMethodAsync('OnWaterfallClick', clickedHz);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Render loop
    // ─────────────────────────────────────────────────────────────────────────

    function renderFrame() {
        rafId = requestAnimationFrame(renderFrame);

        if (dataDirty) {
            dataDirty = false;
            renderSpectrum();
            renderWaterfall();
            overlayDirty = true; // data redraw always needs overlay refresh on top
        }

        if (overlayDirty) {
            overlayDirty = false;
            renderOverlays();
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Spectrum
    // ─────────────────────────────────────────────────────────────────────────

    function renderSpectrum() {
        if (!latestDbm) return;

        const pw = physW(specCanvas), ph = physH(specCanvas);
        const d = dpr();
        const binsIn = latestDbm.length;

        spec.clearRect(0, 0, pw, ph);

        // Build interpolated dBm value per physical pixel column
        const dbmPerPx = new Float32Array(pw);
        for (let x = 0; x < pw; x++) {
            const sf = viewFracToSpanFrac(x / pw);
            const fracBin = sf * binsIn;
            dbmPerPx[x] = lerpDbm(latestDbm, Math.min(fracBin, binsIn - 1));
        }

        // ── Gradient fill ─────────────────────────────────────────────────────
        // For each column, derive a palette color from the peak norm, then draw
        // a vertical gradient from that color (at signal height) to transparent.
        // Batching into a single path per "color band" would be faster but this
        // single-column approach is clear and runs well at 820px.
        for (let x = 0; x < pw; x++) {
            const norm = dbmToNorm(dbmPerPx[x]);
            const sigH = Math.max(1, Math.floor(norm * ph));
            const yTop = ph - sigH;

            const pi = Math.floor(norm * 255) * 4;
            const r = palette[pi], g = palette[pi + 1], b = palette[pi + 2];
            const col = `rgb(${r},${g},${b})`;

            const grad = spec.createLinearGradient(x, yTop, x, ph);
            grad.addColorStop(0, `rgba(${r},${g},${b},0.85)`);
            grad.addColorStop(0.6, `rgba(${r},${g},${b},0.35)`);
            grad.addColorStop(1, `rgba(${r},${g},${b},0.05)`);

            spec.fillStyle = grad;
            spec.fillRect(x, yTop, 1, sigH);
        }

        // ── Smoothed outline ──────────────────────────────────────────────────
        // Catmull-Rom tension spline through every 2nd pixel for performance
        const step = Math.max(1, Math.round(d));  // skip pixels on HiDPI
        const pts = [];
        for (let x = 0; x < pw; x += step) {
            const norm = dbmToNorm(dbmPerPx[x]);
            pts.push([x, ph - norm * ph - 1]);
        }

        spec.save();
        spec.strokeStyle = 'rgba(0, 210, 255, 0.95)';
        spec.lineWidth = 1.5 * d;
        spec.shadowColor = 'rgba(0,180,255,0.5)';
        spec.shadowBlur = 4 * d;
        spec.beginPath();
        drawCatmullRom(spec, pts);
        spec.stroke();
        spec.restore();
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Waterfall
    // ─────────────────────────────────────────────────────────────────────────

    function renderWaterfall() {
        if (rowCount === 0) return;

        const pw = physW(wfCanvas), ph = physH(wfCanvas);
        const imgData = wf.createImageData(pw, ph);
        const data = imgData.data;
        const rowH = ph / Math.min(rowCount, maxRows);

        for (let row = 0; row < rowCount; row++) {
            const idx = ((head - 1 - row) + maxRows) % maxRows;
            const rowDbm = ringBuf[idx];
            if (!rowDbm) continue;

            const binsIn = rowDbm.length;
            const yStart = Math.floor(row * rowH);
            const yEnd = Math.min(ph, Math.floor((row + 1) * rowH) + 1);

            const nextIdx = ((head - 2 - row) + maxRows) % maxRows;
            const nextDbm = ringBuf[nextIdx];

            for (let y = yStart; y < yEnd; y++) {
                const vt = rowH < 1 ? (y - yStart) / Math.max(1, yEnd - yStart) : 0;

                for (let x = 0; x < pw; x++) {
                    // Apply zoom here — only place it should be applied
                    const sf = viewFracToSpanFrac(x / pw);
                    const fracBin = Math.min(sf * binsIn, binsIn - 1);
                    let dbm = lerpDbm(rowDbm, fracBin);

                    if (nextDbm && vt > 0) {
                        dbm = dbm * (1 - vt) + lerpDbm(nextDbm, fracBin) * vt;
                    }

                    const norm = dbmToNorm(dbm);
                    const pi = Math.floor(norm * 255) * 4;
                    const di = (y * pw + x) * 4;
                    data[di] = palette[pi];
                    data[di + 1] = palette[pi + 1];
                    data[di + 2] = palette[pi + 2];
                    data[di + 3] = 255;
                }
            }
        }

        wf.putImageData(imgData, 0, 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Overlays  (drawn on transparent canvases layered on top)
    // ─────────────────────────────────────────────────────────────────────────

    function renderOverlays() {
        const d = dpr();
        const spw = physW(specOverlay), sph = physH(specOverlay);
        const wpw = physW(wfOverlay), wph = physH(wfOverlay);

        specOvl.clearRect(0, 0, spw, sph);
        wfOvl.clearRect(0, 0, wpw, wph);

        // Always-on: VFO marker + filter shade + hover cursor
        drawVfoOverlay(specOvl, spw, sph, d);
        drawVfoOverlay(wfOvl, wpw, wph, d);

        // Registry-based optional overlays
        for (const name of enabledOverlays) {
            const ovl = overlayRegistry[name];
            if (!ovl) continue;
            if (ovl.drawSpec) ovl.drawSpec(specOvl, spw, sph, state, d);
            if (ovl.drawWf) ovl.drawWf(wfOvl, wpw, wph, state, d);
        }
    }

    function drawVfoOverlay(ctx, pw, ph, d) {
        const vfoHz = state.centerHz + state.vfoOffsetHz;
        const vfoX = hzToPhysX(vfoHz, pw);
        const filterLoX = hzToPhysX(vfoHz + state.filterLowHz, pw);
        const filterHiX = hzToPhysX(vfoHz + state.filterHighHz, pw);

        ctx.save();

        // Filter shade
        ctx.fillStyle = 'rgba(0, 180, 255, 0.10)';
        ctx.fillRect(filterLoX, 0, filterHiX - filterLoX, ph);
        ctx.strokeStyle = 'rgba(0, 180, 255, 0.35)';
        ctx.lineWidth = 1 * d;
        vline(ctx, filterLoX, ph);
        vline(ctx, filterHiX, ph);

        // VFO line
        ctx.strokeStyle = 'rgba(255, 220, 0, 0.9)';
        ctx.lineWidth = 1.5 * d;
        ctx.shadowColor = 'rgba(255,200,0,0.4)';
        ctx.shadowBlur = 3 * d;
        vline(ctx, vfoX, ph);

        // Hover cursor
        if (hoverHz !== null) {
            const hx = hzToPhysX(hoverHz, pw);
            ctx.strokeStyle = 'rgba(255,255,255,0.55)';
            ctx.lineWidth = 1 * d;
            ctx.shadowBlur = 0;
            ctx.setLineDash([4 * d, 4 * d]);
            vline(ctx, hx, ph);
            ctx.setLineDash([]);
        }

        ctx.restore();
    }

    // ── Overlay registry ──────────────────────────────────────────────────────

    function buildOverlayRegistry() {
        return {

            // ── dBm scale ticks (spectrum left edge) ──────────────────────────
            dbmScale: {
                drawSpec(ctx, pw, ph, st, d) {
                    const range = st.maxDbm - st.minDbm;
                    const interval = range <= 40 ? 5 : range <= 80 ? 10 : 20;
                    const first = Math.ceil(st.minDbm / interval) * interval;

                    ctx.save();
                    ctx.font = `${10 * d}px monospace`;
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';

                    for (let dbm = first; dbm <= st.maxDbm; dbm += interval) {
                        const norm = (dbm - st.minDbm) / (st.maxDbm - st.minDbm);
                        const y = ph - norm * ph;

                        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
                        ctx.lineWidth = 1 * d;
                        ctx.beginPath();
                        ctx.moveTo(0, y);
                        ctx.lineTo(pw, y);
                        ctx.stroke();

                        ctx.fillStyle = 'rgba(255,255,255,0.45)';
                        ctx.fillText(`${dbm}`, 4 * d, y);
                    }
                    ctx.restore();
                },
                drawWf: null,
            },

            // ── Squelch threshold line ────────────────────────────────────────
            squelchThreshold: {
                drawSpec(ctx, pw, ph, st, d) {
                    const norm = (st.squelchDb - st.minDbm) / (st.maxDbm - st.minDbm);
                    const y = ph - norm * ph;

                    ctx.save();
                    ctx.strokeStyle = 'rgba(255, 80, 80, 0.75)';
                    ctx.lineWidth = 1 * d;
                    ctx.shadowColor = 'rgba(255,60,60,0.4)';
                    ctx.shadowBlur = 3 * d;
                    ctx.setLineDash([6 * d, 3 * d]);
                    ctx.beginPath();
                    ctx.moveTo(0, y);
                    ctx.lineTo(pw, y);
                    ctx.stroke();

                    // Label
                    ctx.setLineDash([]);
                    ctx.shadowBlur = 0;
                    ctx.font = `${10 * d}px monospace`;
                    ctx.textAlign = 'right';
                    ctx.textBaseline = 'bottom';
                    ctx.fillStyle = 'rgba(255,100,100,0.85)';
                    ctx.fillText(`SQ ${st.squelchDb.toFixed(0)}`, pw - 4 * d, y - 2 * d);
                    ctx.restore();
                },
                drawWf: null,
            },

        };
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Event wiring
    // ─────────────────────────────────────────────────────────────────────────

    for (const canvas of [specOverlay, wfOverlay]) {
        canvas.addEventListener('wheel', onWheel, { passive: false });
        canvas.addEventListener('mousemove', onMouseMove);
        canvas.addEventListener('mouseleave', onMouseLeave);
        canvas.addEventListener('click', onClick);
        canvas.style.cursor = 'crosshair';
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Store + start
    // ─────────────────────────────────────────────────────────────────────────

    _instances[specId] = {
        pushLine,
        updateState,
        updatePalette,
        setOverlays,
        dispose() {
            cancelAnimationFrame(rafId);
            resizeObs.disconnect();
            specOverlay.remove();
            wfOverlay.remove();
            for (const canvas of [specOverlay, wfOverlay]) {
                canvas.removeEventListener('wheel', onWheel);
                canvas.removeEventListener('mousemove', onMouseMove);
                canvas.removeEventListener('mouseleave', onMouseLeave);
                canvas.removeEventListener('click', onClick);
            }
        }
    };

    renderFrame();
}

// ── Public API ────────────────────────────────────────────────────────────────

export function pushLine(specId, dbmValues) {
    _instances[specId]?.pushLine(dbmValues);
}

export function updateState(specId, newState) {
    _instances[specId]?.updateState(newState);
}

export function updatePalette(specId, name, minDbm, maxDbm) {
    _instances[specId]?.updatePalette(name, minDbm, maxDbm);
}

export function setOverlays(specId, names) {
    _instances[specId]?.setOverlays(names);
}

export function dispose(specId) {
    _instances[specId]?.dispose();
    delete _instances[specId];
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function createOverlayCanvas(beneath) {
    const ovl = document.createElement('canvas');
    ovl.style.cssText = `
        position: absolute;
        top: 0; left: 0;
        width: 100%; height: 100%;
        pointer-events: auto;
    `;
    // Insert into parent — beneath.parentElement must be position:relative
    beneath.parentElement.style.position = 'relative';
    beneath.parentElement.appendChild(ovl);
    return ovl;
}

function resizeDprCanvas(canvas, cssW, cssH, dpr) {
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
    }
    // Scale context so all draw calls use CSS-pixel coordinates... except
    // we deliberately work in physical pixels throughout for sharpness, so
    // we do NOT apply a ctx.scale here — callers multiply by dpr explicitly.
}

function vline(ctx, x, h) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
}

// Catmull-Rom spline through an array of [x,y] points
function drawCatmullRom(ctx, pts, tension = 0.5) {
    if (pts.length < 2) return;
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(i - 1, 0)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(i + 2, pts.length - 1)];
        const cp1x = p1[0] + (p2[0] - p0[0]) * tension / 3;
        const cp1y = p1[1] + (p2[1] - p0[1]) * tension / 3;
        const cp2x = p2[0] - (p3[0] - p1[0]) * tension / 3;
        const cp2y = p2[1] - (p3[1] - p1[1]) * tension / 3;
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2[0], p2[1]);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Palette
// ─────────────────────────────────────────────────────────────────────────────

function buildPalette(name) {
    const stops = palettes[name] ?? palettes['sdrclassic'];
    const out = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
        const t = i / 255;
        let lo = 0;
        for (let s = 0; s < stops.length - 1; s++)
            if (t >= stops[s][0]) lo = s;
        const [p0, c0] = stops[lo];
        const [p1, c1] = stops[Math.min(lo + 1, stops.length - 1)];
        const f = p1 > p0 ? (t - p0) / (p1 - p0) : 0;
        out[i * 4] = Math.round(c0[0] + (c1[0] - c0[0]) * f);
        out[i * 4 + 1] = Math.round(c0[1] + (c1[1] - c0[1]) * f);
        out[i * 4 + 2] = Math.round(c0[2] + (c1[2] - c0[2]) * f);
        out[i * 4 + 3] = 255;
    }
    return out;
}

const palettes = {
    sdrclassic: [
        [0.00, [0, 0, 0]],
        [0.15, [0, 0, 80]],
        [0.35, [0, 40, 180]],
        [0.55, [0, 200, 200]],
        [0.75, [255, 200, 0]],
        [0.90, [255, 40, 0]],
        [1.00, [255, 255, 255]],
    ],
    grayscale: [
        [0.00, [0, 0, 0]],
        [1.00, [255, 255, 255]],
    ],
    inferno: [
        [0.00, [0, 0, 4]],
        [0.25, [87, 16, 110]],
        [0.50, [188, 55, 84]],
        [0.75, [249, 142, 9]],
        [1.00, [252, 255, 164]],
    ],
    viridis: [
        [0.00, [68, 1, 84]],
        [0.25, [59, 82, 139]],
        [0.50, [33, 145, 140]],
        [0.75, [94, 201, 98]],
        [1.00, [253, 231, 37]],
    ],
    plasma: [
        [0.00, [13, 8, 135]],
        [0.25, [126, 3, 168]],
        [0.50, [204, 71, 120]],
        [0.75, [248, 149, 64]],
        [1.00, [240, 249, 33]],
    ],
};