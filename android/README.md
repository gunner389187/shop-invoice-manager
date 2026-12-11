# Android app

This folder holds the Android version of Shop Invoice Manager, made for phones like the Samsung Galaxy S23 (Android 8 or newer).

It's a **standalone app**: everything is stored on the phone and nothing is sent anywhere. It has no syncing and no test mode. It runs the same app as the Windows version, inside a small Android shell that adds:

- **Camera and gallery** for inspection photos and your logo
- **Saving files** (backups, spreadsheets) to *Downloads › Shop Invoices*
- **Invoice PDFs**: *Share PDF* on any invoice, and *Email* attaches the PDF for you
- **Printing** through Android's print screen (it also has *Save as PDF*)
- **Mail, Messages and phone calls** open in the right app
- **The back button** closes pop-ups and goes back a screen
- **Saving as you go**: changes are written to the phone's storage, including when you switch apps

## Keeping your records safe

Your records live only on the phone. If it's lost, broken or reset, or the app is removed, they go with it. So:

- Every week or so, go to **Settings › Backups › Send a backup…** and pick Gmail or Google Drive. One file holds everything, photos included.
- To restore, or to move to a new phone, install the app and go to **Settings › Backups › Restore from a backup file**.
- The app also keeps a copy of each of the last 7 days on the phone, for undoing a mistake.
- The home screen reminds you when it's been more than two weeks since your last backup.

A backup from the Windows app can be restored here too, which moves your records over. Photos from the Windows app don't come across.

## Getting the APK

GitHub builds it for you. Nothing needs installing on your computer.

1. Push the project to GitHub. The **Actions** tab shows "Android app" running, which takes about 5 minutes.
2. When it's done, open the run and download **Shop-Invoice-Manager-Android** under *Artifacts*. It's a zip with the APK inside.
3. To put the APK on the Releases page, create a release with a tag like `v1.9.0`. The APK is added to it automatically.

## Installing on the S23

1. Open the APK on the phone. Download it from the Releases page in Chrome, or copy it over with a USB cable.
2. If the phone asks, allow *Install unknown apps* for Chrome or My Files.
3. Tap **Install**. Google Play Protect may warn that it doesn't recognise the app. Tap **More details → Install anyway**.

Newer builds install over the old one and keep your data, because every build is signed with the same key (`shared.keystore`).

## Using your own private signing key (optional)

`shared.keystore` is in the project so every build matches. If your repository is public, anyone could sign an app with it. For a private key:

1. Make one: `keytool -genkeypair -keystore release.keystore -alias shopinvoice -keyalg RSA -keysize 2048 -validity 10000`
2. In GitHub go to *Settings → Secrets and variables → Actions* and add `ANDROID_KEYSTORE_BASE64` (the keystore as base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`.

Switching keys means uninstalling the old app once, so back up first.

## Building on your own computer

You'll need Android Studio and Node.js 20.

```bash
npm install
npm run build:android-web     # puts the app page into android/app/src/main/assets/www
```

Then open the `android` folder in Android Studio and press Run. Android Studio offers to set up Gradle the first time.
