// signalhistory.js — scrolling strip-chart of signal level over time
const _instances = {};

export function init(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const MIN_DB = -120, MAX_DB = -20;
    const history = [];
    let rafId;

    function resize() {
        canvas.width = canvas.offsetWidth || canvas.parentElement?.offsetWidth || 600;
        canvas.height = canvas.offsetHeight || canvas.parentElement?.offsetHeight || 50;
    }

    function render() {
        rafId = requestAnimationFrame(render);
        resize();
        const w = canvas.width, h = canvas.height;

        ctx.fillStyle = '#000508';
        ctx.fillRect(0, 0, w, h);

        // Grid lines at -60, -80, -100 dBm
        ctx.strokeStyle = '#0a1e28';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        [-60, -80, -100].forEach(db => {
            const y = h - ((db - MIN_DB) / (MAX_DB - MIN_DB)) * h;
            ctx.beginPath();
            ctx.moveTo(0, y); ctx.lineTo(w, y);
            ctx.stroke();
        });
        ctx.setLineDash([]);

        if (history.length < 2) return;

        // Draw fill under line
        const pts = history.slice(-w);
        const xStep = w / Math.max(pts.length - 1, 1);

        const dbToY = db => h - Math.max(0, Math.min(1, (db - MIN_DB) / (MAX_DB - MIN_DB))) * h;

        ctx.beginPath();
        ctx.moveTo(0, h);
        pts.forEach((db, i) => {
            const x = i * xStep;
            i === 0 ? ctx.lineTo(x, dbToY(db)) : ctx.lineTo(x, dbToY(db));
        });
        ctx.lineTo((pts.length - 1) * xStep, h);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0,200,255,0.06)';
        ctx.fill();

        // Draw signal line
        ctx.beginPath();
        pts.forEach((db, i) => {
            const x = i * xStep, y = dbToY(db);
            i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        });
        ctx.strokeStyle = '#00c8ff';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Current value dot
        if (pts.length > 0) {
            const lastY = dbToY(pts[pts.length - 1]);
            const lastX = (pts.length - 1) * xStep;
            ctx.beginPath();
            ctx.arc(lastX, lastY, 3, 0, Math.PI * 2);
            ctx.fillStyle = '#00c8ff';
            ctx.fill();
        }
    }

    window.addEventListener('resize', resize);
    render();

    _instances[canvasId] = {
        push: db => { history.push(db); if (history.length > 2000) history.shift(); },
        dispose: () => { cancelAnimationFrame(rafId); delete _instances[canvasId]; }
    };
}

export function push(canvasId, db) {
    _instances[canvasId]?.push(db);
}

export function dispose(canvasId) {
    _instances[canvasId]?.dispose();
}