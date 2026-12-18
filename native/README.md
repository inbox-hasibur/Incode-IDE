# Native Mobile Platform & C/C++ Bridges

This folder holds platform-native Android Kotlin templates (`INC-105`, `INC-402`) and C/C++ CMake glue for on-device `llama.cpp` inference (`INC-501`).

## Android (`native/android/`)

1. **`IncodeAgentService.kt`** (`INC-402`):
   - Foreground service (`FOREGROUND_SERVICE_DATA_SYNC`) keeping active Rust agent loops, GGUF downloads, and PRoot builds alive when the user locks the phone or switches apps.
2. **`IncodeVaultPlugin.kt`** (`INC-105`):
   - Hardware-backed Android Keystore AES-256-GCM credential vault storing Gemini, OpenRouter, and GitHub tokens outside readable app preferences or repository files.

### Android Integration Checklist (once Android SDK / NDK is installed)
1. Run `cargo tauri android init`.
2. Copy `native/android/*.kt` into `src-tauri/gen/android/app/src/main/java/dev/incode/ide/`.
3. Register the foreground service and `FOREGROUND_SERVICE_DATA_SYNC` permission in `AndroidManifest.xml`.
4. Wire `IncodeVaultPlugin` into `MainActivity` (`TauriActivity`) so `set_secret` persists to Android Keystore.

## Native C/C++ `llama.cpp` Bridge (`native/cpp/`)

- `CMakeLists.txt`, `incode_llama_bridge.h`, and `incode_llama_bridge.cpp` expose a clean C ABI (`incode_llama_backend_caps`, `incode_llama_is_linked`) compatible with Android NDK (`aarch64-linux-android` + NEON) and desktop CMake builds.
- Enable `-DINCODE_WITH_LLAMA_CPP=ON` with `native/cpp/third_party/llama.cpp` checked out to link `llama` statically alongside `LocalLlamaProvider`.
