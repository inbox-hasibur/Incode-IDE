# Native Mobile Platform Bridges

This folder holds platform-native Android/iOS integration layers designed to attach after running `cargo tauri android init` or `cargo tauri ios init`.

## Android (`native/android/`)

1. **`IncodeAgentService.kt`** (`INC-402`):
   - Foreground service (`FOREGROUND_SERVICE_DATA_SYNC`) keeping active Rust agent loops, GGUF downloads, and PRoot builds alive when the user locks the phone or switches apps.
2. **`IncodeVaultPlugin.kt`** (`INC-105`):
   - Hardware-backed Android Keystore AES-256-GCM credential vault storing Gemini, OpenRouter, and GitHub tokens outside readable app preferences or repository files.

### Integration Checklist (once Android SDK / NDK is installed)
1. Run `cargo tauri android init`.
2. Copy `native/android/*.kt` into `src-tauri/gen/android/app/src/main/java/dev/incode/ide/`.
3. Register the foreground service and `FOREGROUND_SERVICE_DATA_SYNC` permission in `AndroidManifest.xml`.
4. Wire `IncodeVaultPlugin` into `MainActivity` (`TauriActivity`) so `set_secret` persists to Android Keystore.
