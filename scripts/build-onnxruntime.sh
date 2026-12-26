#!/bin/sh
# Builds ONNX Runtime from Microsoft's source as static libraries for the Mac app, with CoreML
# and without telemetry. Needs Xcode, Python 3, Ninja and CMake (CMAKE, or the copy in
# vendor/tools). Run once before building the Mac app; takes a while.
set -eu
cd "$(dirname "$0")/.."
VERSION=v1.32.0
# The oldest macOS the app opens on: bundle.macOS.minimumSystemVersion in src-tauri/tauri.conf.json.
MACOS=13.3
CMAKE=${CMAKE:-"$PWD/vendor/tools/cmake-4.5.2-macos-universal/CMake.app/Contents/bin/cmake"}
[ -x "$CMAKE" ] || CMAKE=$(command -v cmake)
if [ ! -d vendor/onnxruntime-src ]; then
  git clone --depth 1 --branch "$VERSION" --recurse-submodules --shallow-submodules https://github.com/microsoft/onnxruntime.git vendor/onnxruntime-src
fi
BUILD="$PWD/vendor/onnxruntime-build"
cd vendor/onnxruntime-src
./build.sh --config MinSizeRel --build_dir "$BUILD" --cmake_path "$CMAKE" --ctest_path "$(dirname "$CMAKE")/ctest" \
  --cmake_generator Ninja --use_coreml --parallel --skip_tests --compile_no_warning_as_error \
  --osx_arch arm64 --skip_submodule_sync --no_telemetry \
  --cmake_extra_defines CMAKE_POLICY_VERSION_MINIMUM=3.5 CMAKE_OSX_DEPLOYMENT_TARGET=$MACOS
# build.sh drops --apple_deploy_target on a Mac build without a word, and libraries built for the
# newest macOS stop the app from opening on older ones. So look at what was really built.
BUILT=$(find "$BUILD" -name '*.a' -exec otool -l {} + 2>/dev/null | awk '$1 == "minos" {print $2}' | sort -u)
[ "$BUILT" = "$MACOS" ] || { echo "Built for macOS $BUILT, not $MACOS" >&2; exit 1; }
