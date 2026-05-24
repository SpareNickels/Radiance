// audio.js — raw WebSocket binary PCM player
// Receives Int16 mono PCM at 48kHz as binary WebSocket frames.
// No JSON, no SignalR, no serialization overhead.

const SAMPLE_RATE = 48000;
const BUFFER_AHEAD_S = 0.2;  // schedule 200ms ahead to absorb jitter

let _ctx = null;
let _gainNode = null;
let _nextTime = 0;
let _ws = null;

export function init(serverUrl, volume, muted) {
    if (_ctx) return;

    _ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    _gainNode = _ctx.createGain();
    _gainNode.gain.value = muted ? 0 : volume;
    _gainNode.connect(_ctx.destination);
    _nextTime = _ctx.currentTime + BUFFER_AHEAD_S;

    // Open raw WebSocket — binary frames only
    const wsUrl = serverUrl.replace(/^http/, 'ws') + '/ws/audio';
    _ws = new WebSocket(wsUrl);
    _ws.binaryType = 'arraybuffer';

    _ws.onmessage = e => {
        if (_ctx?.state === 'suspended') _ctx.resume();

        // Decode Int16 little-endian → Float32
        const int16 = new Int16Array(e.data);
        const float32 = new Float32Array(int16.length);
        for (let i = 0; i < int16.length; i++)
            float32[i] = int16[i] / 32768.0;

        // Schedule playback
        const buf = _ctx.createBuffer(1, float32.length, SAMPLE_RATE);
        buf.copyToChannel(float32, 0);

        const src = _ctx.createBufferSource();
        src.buffer = buf;
        src.connect(_gainNode);

        const now = _ctx.currentTime;
        if (_nextTime < now + 0.01)
            _nextTime = now + BUFFER_AHEAD_S; // underrun — reset

        src.start(_nextTime);
        _nextTime += buf.duration;
    };

    _ws.onerror = e => console.error('[audio] WebSocket error', e);
    _ws.onclose = () => console.log('[audio] WebSocket closed');
}

export function setVolume(vol) {
    if (_gainNode)
        _gainNode.gain.setTargetAtTime(vol, _ctx.currentTime, 0.01);
}

export function getLatencyMs() {
    if (!_ctx) return 0;
    return Math.round((_nextTime - _ctx.currentTime) * 1000);
}

export function stop() {
    _ws?.close();
    _ws = null;
    _ctx?.close();
    _ctx = null;
    _gainNode = null;
    _nextTime = 0;
}