#!/usr/bin/env bash
set -euo pipefail
: "${ANDROID_JAR:?Set ANDROID_JAR to an Android SDK platform jar}"
: "${R8_JAR:?Set R8_JAR to the R8 jar}"
source_dir="$(dirname "$(realpath "$0")")"
out="$(realpath "$1")"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
javac --release 8 -classpath "$ANDROID_JAR" -d "$work" "$source_dir/DashboardKeys.java"
java -cp "$R8_JAR" com.android.tools.r8.D8 --min-api 26 --lib "$ANDROID_JAR" \
  --output "$out" "$work/DashboardKeys.class"
sha256sum "$out"
