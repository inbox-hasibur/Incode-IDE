#pragma once

#ifdef __cplusplus
extern "C" {
#endif

/// Returns a static JSON string describing compiled native backends (NEON, Vulkan, Metal, stub).
const char* incode_llama_backend_caps(void);

/// Validates whether native in-process GGUF inference is linked in this binary (1 = enabled, 0 = stub).
int incode_llama_is_linked(void);

#ifdef __cplusplus
}
#endif
