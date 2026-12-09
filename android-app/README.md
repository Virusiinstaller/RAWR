# RAWR for Android

This folder turns the web app in `../docs` into an Android app that can go on the Google Play Store. The web app is **bundled inside** the Android app (using [Capacitor](https://capacitorjs.com)), so it works offline and does not need a website to run. Everything is built for you by a GitHub Action, so you do not need Android Studio.

- **App name on the phone:** RAWR
- **Package ID:** `com.rawr.randomaudioworkstationrewind` (in `capacitor.config.json`). Google Play locks this in for good the first time you upload, so change it now if you want a different one.
- **Icon, splash screen:** `assets/` (made from the RAWR "R" and rewind arrows).
- **Saving songs:** on Android the web view cannot download files, so the app writes the song to its cache and opens the phone's share sheet (save to Files, Drive, send to a friend). This is in `docs/app.js` and only runs inside the app.

## 1. Make an upload key (once)

On any computer with Java installed (keep this file safe, and never put it in GitHub):

```
keytool -genkeypair -v -keystore rawr-upload.keystore -alias rawr -keyalg RSA -keysize 2048 -validity 10000
```

Pick a password when asked. Then turn the file into text so GitHub can store it:

```
base64 -w0 rawr-upload.keystore      (on a Mac: base64 -i rawr-upload.keystore)
```

## 2. Add four secrets in GitHub

Repository **Settings > Secrets and variables > Actions > New repository secret**:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the long text from the last step |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password you chose |
| `ANDROID_KEY_ALIAS` | `rawr` |
| `ANDROID_KEY_PASSWORD` | the key password (the same as the keystore password if you were not asked for another) |

You can skip this step to begin with: the build then makes only the test APK.

## 3. Build

The build starts by itself when you open or update a pull request that changes the app, and whenever the app changes on `main`. You can also start it by hand: **Actions** tab > **Build Android app** > **Run workflow** (type a version such as `1.0.0`). After about 10 minutes, open the finished run and download **RAWR-android**. Inside:

- `RAWR-debug.apk`: copy it to an Android phone and open it to try the app (you may need to allow installs from your browser or Files app). **Test this first.**
- `RAWR-release.aab`: the file you upload to Google Play (only if you added the secrets).

Every run raises the app's version code automatically, which Google Play needs for each upload.

## 4. Publish on Google Play

1. Create a developer account at [play.google.com/console](https://play.google.com/console) (one-off fee of about US$25, plus identity verification).
2. **Create app**: name, language, App, Free.
3. **Closed testing first.** If your developer account is a personal one created after 13 November 2023, Google requires a closed test with at least **12 testers who stay opted in for 14 days in a row** before you can apply for production. Upload `RAWR-release.aab` to a closed testing track, add 12 or more testers' Google email addresses (or a Google Group), and send them the test link. [Google's rules](https://support.google.com/googleplay/android-developer/answer/14151465). Organisation accounts do not have this rule.
4. **Store listing:** use the text and pictures in `../store/` (see `../store/listing.md`).
5. **App content** questions: privacy policy `https://virusiinstaller.github.io/RAWR/privacy.html`; no ads; Data safety: no data collected or shared; contains no user accounts; target audience 13+ (or everyone); not a news, health or government app.
6. Turn on **Play App Signing** when prompted (Google keeps the real signing key; your keystore is only the upload key).
7. After the 14 days, **apply for production access**, then release.

## Limits to know about

- I built and tested the web side and the file-saving code (with a pretend phone), but **I have not been able to run the Android build or the app on a real phone**. If the GitHub Action fails, open the failed run, copy the red error lines and send them to me.
- A very long song (100 seconds, everything on) is heavy for older phones. If the app feels slow, it is worth moving the song building into a background worker next.
- Google Play requires new apps to target a recent Android version (API 36 at the time of writing). The build script sets that for you.

## Building on your own computer instead

Needs Node 24+, JDK 21 and the Android SDK (platform 36): `bash android-app/build.sh`. The files appear in `android-app/dist/`.
