#include "incode_llama_bridge.h"

#ifdef INCODE_HAS_LLAMA_CPP
#include "llama.h"
#endif

extern "C" const char* incode_llama_backend_caps(void) {
#ifdef INCODE_HAS_LLAMA_CPP
    #if defined(__aarch64__) || defined(_M_ARM64)
        return "{\"linked\":true,\"arch\":\"arm64\",\"accel\":\"neon\"}";
    #else
        return "{\"linked\":true,\"arch\":\"host\",\"accel\":\"cpu\"}";
    #endif
#else
    return "{\"linked\":false,\"accel\":\"llama-server-http\"}";
#endif
}

extern "C" int incode_llama_is_linked(void) {
#ifdef INCODE_HAS_LLAMA_CPP
    return 1;
#else
    return 0;
#endif
}
