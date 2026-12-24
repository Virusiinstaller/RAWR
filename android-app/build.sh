#!/usr/bin/env bash
# Builds RAWR as an Android app. Run from anywhere; needs Node 22+, JDK 21 and the Android SDK
# (platform 36). The GitHub Action in .github/workflows/android.yml does all of this for you.
#
#   VERSION_NAME   shown to users, e.g. 1.0.0        (default 1.0.0)
#   VERSION_CODE   whole number, must rise every upload to Google Play (default 1)
#   KEYSTORE / KEYSTORE_PASSWORD / KEY_ALIAS / KEY_PASSWORD   sign the release bundle (optional)
set -euo pipefail
cd "$(dirname "$0")"
VERSION_NAME="${VERSION_NAME:-1.0.0}"
VERSION_CODE="${VERSION_CODE:-1}"

# 1. the web app is bundled inside the Android app, so it works offline
rm -rf www android
mkdir www
cp -r ../docs/. www/

# 2. Capacitor and the Android project
npm install
npx cap add android
npx capacitor-assets generate --android --iconBackgroundColor '#181818' --splashBackgroundColor '#181818'
npx cap sync android

# 2b. changing the phone's text size (or display size, dark mode, language) must not restart the app,
#     because a restart reloads the page and clears every sample and setting. Tell Android that the
#     app handles these changes itself.
MANIFEST=android/app/src/main/AndroidManifest.xml
NEED="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|screenLayout|uiMode|navigation|locale|layoutDirection|density|fontScale|fontWeightAdjustment"
if grep -q 'android:configChanges="' "$MANIFEST"; then
  sed -i -E "s#android:configChanges=\"[^\"]*\"#android:configChanges=\"${NEED}\"#" "$MANIFEST"
else
  sed -i -E "0,/<activity/s#<activity#<activity android:configChanges=\"${NEED}\"#" "$MANIFEST"
fi
grep -q 'fontScale' "$MANIFEST" || { echo "Could not set configChanges in the manifest" >&2; exit 1; }
grep -o 'android:configChanges="[^"]*"' "$MANIFEST"

# 3. version numbers, and the newest Android version Google Play asks for (API 36)
APP=android/app/build.gradle
sed -i -E "s/versionCode [0-9]+/versionCode ${VERSION_CODE}/; s/versionName \"[^\"]*\"/versionName \"${VERSION_NAME}\"/" "$APP"
VAR=android/variables.gradle
if [ -f "$VAR" ]; then
  for key in compileSdkVersion targetSdkVersion; do
    cur=$(grep -E "^\s*${key}\s*=" "$VAR" | grep -oE '[0-9]+' | head -1 || true)
    if [ -n "${cur:-}" ] && [ "$cur" -lt 36 ]; then
      sed -i -E "s/(${key}\s*=\s*)[0-9]+/\136/" "$VAR"
    fi
  done
fi
echo "android.suppressUnsupportedCompileSdk=36" >> android/gradle.properties

# 4. build: a debug APK to try on a phone, and the release bundle for Google Play
cd android
chmod +x gradlew
./gradlew --no-daemon assembleDebug
./gradlew --no-daemon bundleRelease

mkdir -p ../dist
cp app/build/outputs/apk/debug/app-debug.apk ../dist/RAWR-debug.apk
AAB=app/build/outputs/bundle/release/app-release.aab
cp "$AAB" ../dist/RAWR-release-unsigned.aab

# 5. sign the bundle with your upload key, if you gave one
if [ -n "${KEYSTORE:-}" ] && [ -f "${KEYSTORE}" ]; then
  cp "$AAB" ../dist/RAWR-release.aab
  jarsigner -sigalg SHA256withRSA -digestalg SHA-256 \
    -keystore "$KEYSTORE" -storepass "$KEYSTORE_PASSWORD" -keypass "$KEY_PASSWORD" \
    ../dist/RAWR-release.aab "$KEY_ALIAS"
  jarsigner -verify ../dist/RAWR-release.aab | head -2
  rm ../dist/RAWR-release-unsigned.aab
fi
# 6. show what was built, so the log proves the package ID and Android version
AAPT=$(ls "${ANDROID_HOME:-/usr/local/lib/android/sdk}"/build-tools/*/aapt2 2>/dev/null | tail -1 || true)
if [ -n "${AAPT:-}" ]; then
  "$AAPT" dump badging ../dist/RAWR-debug.apk | grep -E "^package:|^sdkVersion|^targetSdkVersion|^application-label:" || true
fi
ls -la ../dist
