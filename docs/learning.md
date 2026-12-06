# Phase 1 — Signals as Math (the real foundation)

Before touching radios, you need to internalize what a “signal” actually is.

### Core concepts

* Time-domain vs frequency-domain
* Complex numbers (not optional for SDR)
* Euler’s formula (this is *the* bridge)
* Sampling (Nyquist, aliasing)

### Critical idea

A signal is just:

> “A function over time that can be decomposed into sinusoids”

That’s Fourier Transform.

---

### What to *actually do*

* Write a small Python notebook:

  * Generate sine waves
  * Add them together
  * Run an FFT and visualize

* Internalize:

  * Frequency = rotation rate
  * Phase = starting angle
  * Amplitude = magnitude

---

# Phase 2 — What is a radio signal?

Now map math → physics.

### Key idea

Radio is just:

> Electromagnetic waves carrying a modulated signal

A transmitter takes:

```
baseband signal → shifts it up to a carrier frequency
```

That carrier is just:

```
cos(2π f_c t)
```

---

### Modulation (conceptual first)

* AM → vary amplitude
* FM → vary frequency
* PM → vary phase

At this stage:
Don’t memorize—*visualize what changes over time*

---

# Phase 3 — AM deeply (this unlocks sidebands)

AM is where things get real.

## Standard AM signal:

s(t) = (1 + m(t)) \cos(2\pi f_c t)

Where:

* ( m(t) ) = audio signal
* ( f_c ) = carrier

---

### What matters

When you multiply signals → **frequencies shift**

This creates:

* Carrier at ( f_c )
* Upper sideband at ( f_c + f )
* Lower sideband at ( f_c - f )

---

### Key realization

Sidebands are not magic:

> They are just the frequency content of your signal shifted up

This leads directly to:

* Single-sideband modulation (SSB)
* Bandwidth efficiency concepts

---

# Phase 4 — FM (nonlinear but intuitive)

FM looks harder but is conceptually clean:

## FM signal:

s(t) = \cos\left(2\pi f_c t + 2\pi k_f \int m(t) dt\right)

---

### What’s actually happening

* The *rate of phase change* = frequency
* The signal “wiggles faster/slower” based on audio

---

### Key insight

FM spreads energy across many sidebands
→ bandwidth depends on modulation depth

This explains:

* Why WFM sounds good (wide bandwidth)
* Why NFM is narrow but lower fidelity

---

# Phase 5 — IQ (this is the turning point)

This is where SDR becomes understandable.

## Core idea

Instead of:

```
real signal: cos(ωt)
```

We use:

```
complex signal: I + jQ
```

Which corresponds to:
e^{j\omega t} = \cos(\omega t) + j\sin(\omega t)

---

### What I and Q *actually are*

* I = in-phase (cosine)
* Q = quadrature (sine, 90° shifted)

Together they represent:

> A rotating vector in the complex plane

---

### Why this matters

IQ lets you:

* Represent amplitude *and* phase cleanly
* Shift frequencies with multiplication
* Demodulate everything in software

---

# Phase 6 — Demodulation (practical understanding)

Now everything comes together.

## AM demodulation

* Envelope detection
* Or: magnitude of IQ signal

```
audio ≈ sqrt(I² + Q²)
```

---

## FM demodulation

* Extract phase change over time

```
audio ≈ derivative of phase
```

This is why:

* FM demod = angle difference between samples

---

## SSB

* Filter out one sideband
* Mix down to audio

---

## CW (Morse)

* Just detect presence of a tone

---

## FT8

* Narrowband digital mode
* Uses:

  * Precise timing
  * Frequency shift keying
  * FFT-based decoding

---

# Phase 7 — Build your own SDR pipeline (critical)

This is where it becomes *real*.

Given your SDR (RSPdx), you should:

### Step-by-step pipeline

1. Capture IQ samples
2. Tune (frequency shift)
3. Filter (bandpass)
4. Demodulate
5. Play audio

---

### Minimal experiments to run

* Plot IQ constellation (complex plane)
* Tune a station manually in code
* Implement:

  * AM demod
  * FM demod

---

# Phase 8 — Mental models that matter

These are the “expert-level simplifications”:

### 1. Everything is frequency shifting

Mixing = multiplying by a complex exponential

---

### 2. Filters define reality

What you *don’t* filter is just as important

---

### 3. IQ is just rotation

Frequency = how fast the vector spins

---

### 4. Demodulation = extracting change

* AM → amplitude
* FM → phase velocity

---

# Suggested resources (high signal, low fluff)

### Videos / intuition

* 3Blue1Brown (Fourier + complex numbers)
* MIT OpenCourseWare (Signals & Systems)

### SDR-specific

* GNU Radio
* SDR++ (you’ve seen it, but useful reference)

### Books

* “Understanding Digital Signal Processing” — Lyons
* “Software Defined Radio using MATLAB & Simulink”
