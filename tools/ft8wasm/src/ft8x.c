// FT8 / FT4 decoder + encoder for Radiance, built on ft8_lib (MIT) and compiled to WebAssembly.
// Derived from the demo code in ft8_lib and the ft8js wrapper (both MIT); see THIRD-PARTY-NOTICES.
//
// Differences from ft8js: one module serves both protocols (init_decode picks one), nothing is
// asynchronous (no Asyncify), and the encoder is here too so tests can synthesize FT4 slots.

#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <math.h>
#include <stdbool.h>

#include <ft8/decode.h>
#include <ft8/encode.h>
#include <ft8/message.h>
#include <ft8/constants.h>

#include <common/common.h>
#include <common/monitor.h>

#define LOG_LEVEL LOG_FATAL
#include <ft8/debug.h>

#define RESULT_SIZE 4096

static const int kMin_score = 1;            // minimum sync score for a candidate
static const int kMax_candidates = 200;
static const int kLDPC_iterations = 25;
static const int kMax_decoded_messages = 50;
static const int kFreq_osr = 2;             // frequency oversampling (bin subdivision)
static const int kTime_osr = 2;             // time oversampling (symbol subdivision)
static const int sample_rate = 12000;

// One monitor per protocol, created on first use.
static monitor_t mon_ft8, mon_ft4;
static bool have_ft8 = false, have_ft4 = false;

// ---- callsign hash table (lets "<...>" hashed calls resolve once seen in full) ----

#define CALLSIGN_HASHTABLE_SIZE 256

static struct
{
    char callsign[12];
    uint32_t hash;      // 8 MSBs: age; 22 LSBs: hash
} callsign_hashtable[CALLSIGN_HASHTABLE_SIZE];

static int callsign_hashtable_size;

static void hashtable_init(void)
{
    callsign_hashtable_size = 0;
    memset(callsign_hashtable, 0, sizeof(callsign_hashtable));
}

static void hashtable_cleanup(uint8_t max_age)
{
    for (int i = 0; i < CALLSIGN_HASHTABLE_SIZE; ++i)
    {
        if (callsign_hashtable[i].callsign[0] == '\0') continue;
        uint8_t age = (uint8_t)(callsign_hashtable[i].hash >> 24);
        if (age > max_age)
        {
            callsign_hashtable[i].callsign[0] = '\0';
            callsign_hashtable[i].hash = 0;
            callsign_hashtable_size--;
        }
        else
        {
            callsign_hashtable[i].hash = (((uint32_t)age + 1u) << 24) | (callsign_hashtable[i].hash & 0x3FFFFFu);
        }
    }
}

static void hashtable_add(const char* callsign, uint32_t hash)
{
    uint16_t hash10 = (hash >> 12) & 0x3FFu;
    int idx = (hash10 * 23) % CALLSIGN_HASHTABLE_SIZE;
    while (callsign_hashtable[idx].callsign[0] != '\0')
    {
        if (((callsign_hashtable[idx].hash & 0x3FFFFFu) == hash) && (0 == strcmp(callsign_hashtable[idx].callsign, callsign)))
        {
            callsign_hashtable[idx].hash &= 0x3FFFFFu;   // already known: reset its age
            return;
        }
        idx = (idx + 1) % CALLSIGN_HASHTABLE_SIZE;
    }
    callsign_hashtable_size++;
    strncpy(callsign_hashtable[idx].callsign, callsign, 11);
    callsign_hashtable[idx].callsign[11] = '\0';
    callsign_hashtable[idx].hash = hash;
}

static bool hashtable_lookup(ftx_callsign_hash_type_t hash_type, uint32_t hash, char* callsign)
{
    uint8_t hash_shift = (hash_type == FTX_CALLSIGN_HASH_10_BITS) ? 12 : (hash_type == FTX_CALLSIGN_HASH_12_BITS ? 10 : 0);
    uint16_t hash10 = (hash >> (12 - hash_shift)) & 0x3FFu;
    int idx = (hash10 * 23) % CALLSIGN_HASHTABLE_SIZE;
    while (callsign_hashtable[idx].callsign[0] != '\0')
    {
        if (((callsign_hashtable[idx].hash & 0x3FFFFFu) >> hash_shift) == hash)
        {
            strcpy(callsign, callsign_hashtable[idx].callsign);
            return true;
        }
        idx = (idx + 1) % CALLSIGN_HASHTABLE_SIZE;
    }
    callsign[0] = '\0';
    return false;
}

static ftx_callsign_hash_interface_t hash_if = {
    .lookup_hash = hashtable_lookup,
    .save_hash = hashtable_add
};

// ---- decode ----

static void decode(const monitor_t* mon, char* results)
{
    const ftx_waterfall_t* wf = &mon->wf;
    ftx_candidate_t candidate_list[kMax_candidates];
    int num_candidates = ftx_find_candidates(wf, kMax_candidates, candidate_list, kMin_score);

    int num_decoded = 0;
    ftx_message_t decoded[kMax_decoded_messages];
    ftx_message_t* decoded_hashtable[kMax_decoded_messages];
    for (int i = 0; i < kMax_decoded_messages; ++i) decoded_hashtable[i] = NULL;

    size_t used = strlen(results);

    for (int idx = 0; idx < num_candidates; ++idx)
    {
        const ftx_candidate_t* cand = &candidate_list[idx];

        float freq_hz = (mon->min_bin + cand->freq_offset + (float)cand->freq_sub / wf->freq_osr) / mon->symbol_period;
        float time_sec = (cand->time_offset + (float)cand->time_sub / wf->time_osr) * mon->symbol_period;

        ftx_message_t message;
        ftx_decode_status_t status;
        if (!ftx_decode_candidate(wf, cand, kLDPC_iterations, &message, &status)) continue;

        // Skip duplicates (the same message found at two nearby candidates).
        int idx_hash = message.hash % kMax_decoded_messages;
        bool found_empty_slot = false, found_duplicate = false;
        do
        {
            if (decoded_hashtable[idx_hash] == NULL) found_empty_slot = true;
            else if ((decoded_hashtable[idx_hash]->hash == message.hash)
                  && (0 == memcmp(decoded_hashtable[idx_hash]->payload, message.payload, sizeof(message.payload)))) found_duplicate = true;
            else idx_hash = (idx_hash + 1) % kMax_decoded_messages;
        } while (!found_empty_slot && !found_duplicate);

        if (!found_empty_slot) continue;

        memcpy(&decoded[idx_hash], &message, sizeof(message));
        decoded_hashtable[idx_hash] = &decoded[idx_hash];
        ++num_decoded;

        char text[FTX_MAX_MESSAGE_LENGTH];
        ftx_message_offsets_t offsets;   // required by this ft8_lib version; the field positions are not used
        ftx_message_rc_t unpack_status = ftx_message_decode(&message, &hash_if, text, &offsets);
        if (unpack_status != FTX_MESSAGE_RC_OK)
            snprintf(text, sizeof(text), "Error [%d] while unpacking!", (int)unpack_status);

        // One row per decode: score/2 (not a real SNR; the caller measures its own), dt, df, text.
        char row[FTX_MAX_MESSAGE_LENGTH + 48];
        int n = snprintf(row, sizeof(row), "%f,%f,%f,%s\n", cand->score * 0.5f, time_sec, freq_hz, text);
        if (n > 0 && used + (size_t)n < RESULT_SIZE)
        {
            memcpy(results + used, row, (size_t)n + 1);
            used += (size_t)n;
        }
    }
    hashtable_cleanup(10);
}

/** Make (once) and return the decoder for a protocol: 0 = FT8, 1 = FT4. */
monitor_t* init_decode(int ft4)
{
    if (!have_ft8 && !have_ft4) hashtable_init();
    monitor_t* mon = ft4 ? &mon_ft4 : &mon_ft8;
    bool* have = ft4 ? &have_ft4 : &have_ft8;
    if (!*have)
    {
        monitor_config_t cfg = {
            .f_min = 200,
            .f_max = 3000,
            .sample_rate = sample_rate,
            .time_osr = kTime_osr,
            .freq_osr = kFreq_osr,
            .protocol = ft4 ? FTX_PROTOCOL_FT4 : FTX_PROTOCOL_FT8
        };
        monitor_init(mon, &cfg);
        *have = true;
    }
    return mon;
}

/** Decode one slot (15 s for FT8, 7.5 s for FT4) of 12 kHz float audio into `results` (RESULT_SIZE bytes). */
void exec_decode(monitor_t* mon, const float* signal, char* results)
{
    int num_samples = (int)(((mon == &mon_ft4) ? FT4_SLOT_TIME : FT8_SLOT_TIME) * sample_rate);
    for (int pos = 0; pos + mon->block_size <= num_samples; pos += mon->block_size)
        monitor_process(mon, signal + pos);

    memset(results, 0, RESULT_SIZE);
    decode(mon, results);
    monitor_reset(mon);
}

int result_size(void) { return RESULT_SIZE; }
int slot_samples(int ft4) { return (int)((ft4 ? FT4_SLOT_TIME : FT8_SLOT_TIME) * sample_rate); }

// ---- encode (used by tests to make synthetic slots) ----

#define FT8_SYMBOL_BT 2.0f
#define FT4_SYMBOL_BT 1.0f
#define GFSK_CONST_K 5.336446f   // pi * sqrt(2 / log(2))

static void gfsk_pulse(int n_spsym, float symbol_bt, float* pulse)
{
    for (int i = 0; i < 3 * n_spsym; ++i)
    {
        float t = i / (float)n_spsym - 1.5f;
        float arg1 = GFSK_CONST_K * symbol_bt * (t + 0.5f);
        float arg2 = GFSK_CONST_K * symbol_bt * (t - 0.5f);
        pulse[i] = (erff(arg1) - erff(arg2)) / 2;
    }
}

static void synth_gfsk(const uint8_t* symbols, int n_sym, float f0, float symbol_bt, float symbol_period, int signal_rate, float* signal)
{
    int n_spsym = (int)(0.5f + signal_rate * symbol_period);
    int n_wave = n_sym * n_spsym;
    float hmod = 1.0f;
    float dphi_peak = 2 * M_PI * hmod / n_spsym;

    float* dphi = (float*)malloc(sizeof(float) * (n_wave + 2 * n_spsym));
    float* pulse = (float*)malloc(sizeof(float) * 3 * n_spsym);
    for (int i = 0; i < n_wave + 2 * n_spsym; ++i) dphi[i] = 2 * M_PI * f0 / signal_rate;
    gfsk_pulse(n_spsym, symbol_bt, pulse);

    for (int i = 0; i < n_sym; ++i)
    {
        int ib = i * n_spsym;
        for (int j = 0; j < 3 * n_spsym; ++j) dphi[j + ib] += dphi_peak * symbols[i] * pulse[j];
    }
    for (int j = 0; j < 2 * n_spsym; ++j)
    {
        dphi[j] += dphi_peak * pulse[j + n_spsym] * symbols[0];
        dphi[j + n_sym * n_spsym] += dphi_peak * pulse[j] * symbols[n_sym - 1];
    }

    float phi = 0;
    for (int k = 0; k < n_wave; ++k)
    {
        signal[k] = sinf(phi);
        phi = fmodf(phi + dphi[k + n_spsym], 2 * M_PI);
    }
    int n_ramp = n_spsym / 8;
    for (int i = 0; i < n_ramp; ++i)
    {
        float env = (1 - cosf(2 * M_PI * i / (2 * n_ramp))) / 2;
        signal[i] *= env;
        signal[n_wave - 1 - i] *= env;
    }
    free(dphi);
    free(pulse);
}

/** Number of samples exec_encode writes for a protocol. */
int encode_samples(int ft4)
{
    int n_spsym = (int)(0.5f + sample_rate * (ft4 ? FT4_SYMBOL_PERIOD : FT8_SYMBOL_PERIOD));
    return (ft4 ? FT4_NN : FT8_NN) * n_spsym;
}

/** Synthesize `message` at audio frequency `frequency` Hz into `signal` (encode_samples floats). 0 on success. */
int exec_encode(const char* message, float frequency, int ft4, float* signal)
{
    ftx_message_t msg;
    if (ftx_message_encode(&msg, NULL, message) != FTX_MESSAGE_RC_OK) return -2;

    int num_tones = ft4 ? FT4_NN : FT8_NN;
    uint8_t tones[FT4_NN];
    if (ft4) ft4_encode(msg.payload, tones); else ft8_encode(msg.payload, tones);

    synth_gfsk(tones, num_tones, frequency,
               ft4 ? FT4_SYMBOL_BT : FT8_SYMBOL_BT,
               ft4 ? FT4_SYMBOL_PERIOD : FT8_SYMBOL_PERIOD,
               sample_rate, signal);
    return 0;
}
