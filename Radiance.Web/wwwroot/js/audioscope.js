const _instances = {};

export function init(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let rafId, t = 0;

    function setSize(w, h) {
        canvas.width = w;
        canvas.height = h;
    }

    // ResizeObserver fires as soon as the container has real dimensions,
    // and again whenever the layout changes — no offsetWidth=0 problem.
    const ro = new ResizeObserver(entries => {
        for (const entry of entries) {
            const { width, height } = entry.contentRect;
            if (width > 0 && height > 0) setSize(width, height);
        }
    });
    ro.observe(canvas.parentElement ?? canvas);

    // Fallback: also set size immediately if already laid out
    if (canvas.offsetWidth > 0) setSize(canvas.offsetWidth, canvas.offsetHeight);

    function render() {
        rafId = requestAnimationFrame(render);
        const w = canvas.width, h = canvas.height;
        if (w === 0 || h === 0) return; // not laid out yet — skip frame

        const mid = h / 2;

        ctx.fillStyle = '#000508';
        ctx.fillRect(0, 0, w, h);

        // Grid
        ctx.strokeStyle = '#0a1e28';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        [0.25, 0.5, 0.75].forEach(f => {
            ctx.moveTo(0, h * f); ctx.lineTo(w, h * f);
            ctx.moveTo(w * f, 0); ctx.lineTo(w * f, h);
        });
        ctx.stroke();
        ctx.setLineDash([]);

        // Voice-like AM envelope
        const envelope = 0.3
            + 0.25 * Math.abs(Math.sin(t * 1.3))
            + 0.15 * Math.abs(Math.sin(t * 0.7 + 0.4))
            + 0.08 * Math.abs(Math.sin(t * 2.1 + 1.1));
        const amp = Math.min(envelope, 0.85) * mid * 0.85;

        ctx.strokeStyle = '#00e080';
        ctx.lineWidth = 1.5;
        ctx.shadowColor = 'rgba(0,224,128,0.3)';
        ctx.shadowBlur = 3;
        ctx.beginPath();
        for (let x = 0; x < w; x++) {
            const phase = (x / w) * Math.PI * 2 * 12;
            const sig = Math.sin(phase) * 0.60
                + Math.sin(phase * 1.333 + 0.3) * 0.25
                + Math.sin(phase * 1.777 + 0.7) * 0.12
                + Math.sin(phase * 2.222 + 1.1) * 0.06;
            const y = mid - sig * amp;
            x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Phosphor persistence ghost
        ctx.fillStyle = 'rgba(0,0,0,0.15)';
        ctx.fillRect(0, 0, w, h);

        t += 0.016;
    }

    render();

    _instances[canvasId] = {
        dispose: () => {
            cancelAnimationFrame(rafId);
            ro.disconnect();
            delete _instances[canvasId];
        }
    };
}

export function dispose(canvasId) {
    _instances[canvasId]?.dispose();
}