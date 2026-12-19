<#
.SYNOPSIS
  Safe, idempotent Android SDK (API 36) + NDK 27 + Tauri 2.0 Mobile bootstrap check for Windows.
  Refuses to download multi-GB SDK/NDK payloads unless the target drive has >= 15 GB free.
#>
param(
  [int]$MinFreeGb = 15,
  [string]$NdkVersion = "27.2.12479018",
  [string]$SdkRoot = "$env:LOCALAPPDATA\Android\Sdk"
)

$ErrorActionPreference = "Stop"

$drive = Split-Path -Qualifier $SdkRoot
$freeBytes = (Get-PSDrive ($drive.TrimEnd(':'))).Free
$freeGb = [math]::Round($freeBytes / 1GB, 1)
Write-Host "Drive $drive free space: $freeGb GB (minimum required for Android Studio/SDK/NDK: $MinFreeGb GB)"

if ($freeGb -lt $MinFreeGb) {
  Write-Warning "Insufficient disk space on $drive ($freeGb GB < $MinFreeGb GB)."
  Write-Host "Recommended options:"
  Write-Host "  1. Free at least $MinFreeGb GB on $drive (or install SDK onto another drive via -SdkRoot D:\Android\Sdk)."
  Write-Host "  2. Or build ARM64 Android APK in the cloud for free via GitHub Actions (.github/workflows/release.yml -> Run workflow)."
  exit 2
}

Write-Host "Checking prerequisites..."
foreach ($cmd in @("java", "adb", "sdkmanager", "cmake", "cargo-ndk", "cargo-tauri")) {
  $found = Get-Command $cmd -ErrorAction SilentlyContinue
  if ($found) { Write-Host "  [OK] $cmd -> $($found.Source)" }
  else { Write-Host "  [MISSING] $cmd" }
}

Write-Host "`nAdding Rust target aarch64-linux-android..."
rustup target add aarch64-linux-android

if (-not (Get-Command cargo-ndk -ErrorAction SilentlyContinue)) {
  Write-Host "Installing cargo-ndk..."
  cargo install cargo-ndk --locked
}

if (-not (Get-Command cargo-tauri -ErrorAction SilentlyContinue)) {
  Write-Host "Installing tauri-cli..."
  cargo install tauri-cli --locked
}

if (-not (Test-Path "$SdkRoot\cmdline-tools\latest\bin\sdkmanager.bat")) {
  Write-Warning "Android SDK command-line tools not found at $SdkRoot."
  Write-Host "Install Android Studio via: winget install Google.AndroidStudio"
  Write-Host "Then install SDK Platform 36, Build-Tools 35.0.0, and NDK $NdkVersion via SDK Manager."
  exit 1
}

Write-Host "Installing SDK packages (API 36 + NDK $NdkVersion)..."
& "$SdkRoot\cmdline-tools\latest\bin\sdkmanager.bat" "platform-tools" "platforms;android-36" "build-tools;35.0.0" "ndk;$NdkVersion"

$env:ANDROID_HOME = $SdkRoot
$env:NDK_HOME = "$SdkRoot\ndk\$NdkVersion"
$env:ANDROID_NDK_HOME = $env:NDK_HOME

Write-Host "Verifying Rust + C core crates for Android ARM64..."
cargo ndk -t arm64-v8a check -p incode-core -p incode-index -p incode-git -p incode-providers -p incode-runtime -p incode-bridge

if (-not (Test-Path "src-tauri\gen\android")) {
  Write-Host "Initializing Tauri 2.0 Android project..."
  cargo tauri android init --ci
}

$ktDest = "src-tauri\gen\android\app\src\main\java\dev\incode\ide"
New-Item -ItemType Directory -Force -Path $ktDest | Out-Null
Copy-Item -Force "native\android\*.kt" $ktDest

Write-Host "`nChecking connected ARM64 Android devices:"
& "$SdkRoot\platform-tools\adb.exe" devices
Write-Host "`nReady. Run: cargo tauri android dev --target aarch64"
