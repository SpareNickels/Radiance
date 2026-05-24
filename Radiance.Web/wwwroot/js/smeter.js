const _instances = {};

// S1 = -121 dBm, each S-unit = 6 dB, 14 segments total (9 S + 3 +dB + 2 OV)
function segThreshold(i) { return -121 + i * 6; }

function sLabel(dbm) {
    if (dbm >= -73) {
        const over = Math.round((dbm + 73) / 10) * 10;
        return over > 0 ? `S9 +${over}` : 'S9';
    }
    const s = Math.max(1, Math.min(9, Math.floor((dbm + 121) / 6) + 1));
    return `S${s}`;
}

export function init(barContainerId, readoutId, metaId) {
    const barWrap = document.getElementById(barContainerId);
    const readout = document.getElementById(readoutId);
    const meta = document.getElementById(metaId);
    if (!barWrap) return;

    _instances[barContainerId] = {
        update(dbm, snrDb, squelched) {
            // Update bar wells
            const wells = barWrap.querySelectorAll('.smeter-well');
            wells.forEach((well, i) => {
                const lit = dbm >= segThreshold(i);
                const bar = well.querySelector('.smeter-bar');

                // Segment color class
                const cls = i < 9 ? 's-lit' : i < 12 ? 's9-lit' : 'ov-lit';

                well.classList.toggle('dim', !lit);
                if (bar) {
                    bar.className = `smeter-bar ${lit ? cls : 'dim'}`;
                }
            });

            // Update readout values
            if (readout) {
                const vals = readout.querySelectorAll('.smeter-readout-val');
                if (vals[0]) vals[0].textContent = dbm.toFixed(1);
                if (vals[1]) vals[1].textContent = snrDb.toFixed(1);

                const badge = readout.querySelector('.smeter-sq-badge span');
                const dot = readout.querySelector('.smeter-sq-dot');
                if (badge) {
                    badge.textContent = squelched ? 'SQ CLOSED' : 'SQ OPEN';
                    badge.style.color = squelched ? 'var(--warn)' : 'var(--text-secondary)';
                }
                if (dot) {
                    dot.className = `smeter-sq-dot ${squelched ? 'closed' : 'open'}`;
                }
            }

            // Update faceplate meta S-label
            if (meta) meta.textContent = sLabel(dbm);
        },
        dispose() { delete _instances[barContainerId]; }
    };
}

export function update(barContainerId, dbm, snrDb, squelched) {
    _instances[barContainerId]?.update(dbm, snrDb, squelched);
}

export function dispose(barContainerId) {
    _instances[barContainerId]?.dispose();
}