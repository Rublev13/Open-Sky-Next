// transcribe.cpp 0.6.0. No sockets, file recordings or CLI
// arguments. The parent owns both pipes. One session processes clips in order.
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#endif
#include <algorithm>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <thread>
#include <vector>
#include "transcribe.h"

static bool reply(uint32_t size, const char* text = nullptr) {
    return fwrite(&size, sizeof(size), 1, stdout) == 1 &&
           (!text || fwrite(text, 1, size, stdout) == size) &&
           fflush(stdout) == 0;
}

int main() {
#ifdef _WIN32
    if (_setmode(_fileno(stdin), _O_BINARY) < 0 ||
        _setmode(_fileno(stdout), _O_BINARY) < 0) return 1;
    // Both ggml and transcribe are linked statically. No plugin search.
    if (!SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32)) return 2;
#endif
    if (strcmp(transcribe_version(), TRANSCRIBE_VERSION) != 0) return 5;
    transcribe_backend_init_params backend;
    transcribe_backend_init_params_init(&backend);
    backend.allowed_backends = TRANSCRIBE_BACKEND_MASK_CPU;
    if (transcribe_init_backends_ex(&backend) != TRANSCRIBE_OK) return 6;
    transcribe_model_load_params model;
    transcribe_model_load_params_init(&model);
    model.backend = TRANSCRIBE_BACKEND_CPU;
    transcribe_session_params options;
    transcribe_session_params_init(&options);
    options.n_threads = std::clamp(std::thread::hardware_concurrency() / 2, 1u, 6u);
    transcribe_session* session = nullptr;
    if (transcribe_open("gigaam-v4-e2e-rnnt-Q8_0.gguf", &model,
                        &options, &session) != TRANSCRIBE_OK) return 7;
    transcribe_run_params run;
    transcribe_run_params_init(&run);
    run.timestamps = TRANSCRIBE_TIMESTAMPS_NONE;
    // Each frame is uint32 LE byte length followed by PCM16 LE, mono 16 kHz.
    // 0xffffffff is reserved for inference failure. Never emit partial words
    // on errors or reuse a previous transcript.
    bool ok = reply(0x314e534f); // OSN1
    uint32_t bytes;
    while (ok && fread(&bytes, sizeof(bytes), 1, stdin) == 1) {
        if (!bytes || bytes % 2 || bytes > 30 * 32000) { ok = false; break; }
        std::vector<int16_t> audio(bytes / 2);
        if (fread(audio.data(), 1, bytes, stdin) != bytes) { ok = false; break; }
        std::vector<float> pcm(audio.size());
        for (size_t i = 0; i < audio.size(); ++i) pcm[i] = audio[i] / 32768.0f;
        const auto status = transcribe_run(session, pcm.data(), int(pcm.size()), &run);
        const char* text = status == TRANSCRIBE_OK ? transcribe_full_text(session) : nullptr;
        const size_t count = text ? strlen(text) : 0;
        ok = text && count <= 65536 ? reply(uint32_t(count), text) : reply(UINT32_MAX);
    }
    transcribe_session_free(session);
    return ok ? 0 : 8;
}
