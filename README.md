# Radiance

```mermaid
---
title: Radiance — System Overview
---
flowchart LR

    subgraph hardware["Hardware"]
        sdr["RSPdx-R2"]
        svc["SDRplay API Service"]
        sdr <-->|USB| svc
    end

    subgraph server["Radiance.Server"]
        dll["sdrplay_api.dll"]
        dsp["DSP Pipeline"]
        pm["Pipeline Manager"]
        hub["SignalR Hub"]
        svc <-->|named pipe| dll
        dll -->|IQ stream| dsp
        dsp -->|waterfall, audio, decoded text| hub
        pm -->|graph config| dsp
    end

    subgraph client["Radiance.Web"]
        ui["Rack UI"]
        ctrl["Control Panels"]
        hub <-->|WebSocket| ui
        ctrl -->|PipelineConfig| hub
    end

    subgraph remote["Remote Access"]
        cf["Cloudflare Tunnel"]
        dad["Dad's Browser"]
        hub <-->|WSS| cf <--> dad
    end
```

```mermaid
---
title: Radiance — DSP Pipeline
---
flowchart TD

    iq["IQ Source
    10 MSPS ring buffer"]

    nb["Noise Blanker
    optional"]

    iq --> nb

    nb --> fft["FFT Node
    2048-point Hann"]

    nb --> ch["Channelizer
    offset + decimate"]

    fft -->|"float[] bins"| bcast["Sequence Stamper
    + Broadcaster"]

    subgraph vfo_a["VFO A"]
        demod_a["Demod
        AM / NFM / USB / LSB / CW"]
        sq_a["Squelch"]
        enc_a["Opus Encoder
        100ms chunks"]
        demod_a --> sq_a --> enc_a
    end

    subgraph vfo_b["VFO B"]
        demod_b["Demod"]
        sq_b["Squelch"]
        enc_b["Opus Encoder"]
        demod_b --> sq_b --> enc_b
    end

    ch --> demod_a
    ch --> demod_b

    enc_a -->|AudioChunk| bcast
    enc_b -->|AudioChunk| bcast

    subgraph decoders["Decoder Taps (optional)"]
        morse["Morse"]
        ft8["FT8"]
        whisper["Whisper / GPU"]
        ctcss["CTCSS / DCS"]
    end

    demod_a -->|AF audio tap| decoders

    decoders -->|decoded events| bcast

    bcast -->|SignalR| hub["SignalR Hub"]
```

## Documentation

- [`docs/design.md`](docs/design.md): UI design decisions: modules and roles, radio capabilities (and how to add a radio), layout, settings and storage, memory, catalog, location, reference data.
