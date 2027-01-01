#!/usr/bin/env bash
# اختبار JNI حقيقي على المضيف: يبني libnexus_core بميزة jni ويستدعيه من JVM
# بنفس أسماء رموز com.nexuslink.mobile.NexusCoreNative التي يستعملها أندرويد.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --release --features jni --quiet
LIB="${CARGO_TARGET_DIR:-target}/release/libnexus_core.so"
OUT="$(mktemp -d)"
javac -encoding UTF-8 -d "$OUT" jni-test/com/nexuslink/mobile/NexusCoreNative.java jni-test/JniRoundTrip.java
java -Dfile.encoding=UTF-8 -Dnexus.lib="$(realpath "$LIB")" -cp "$OUT" JniRoundTrip
