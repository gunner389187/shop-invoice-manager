# Android app

This folder holds the Android version of Shop Invoice Manager, made for phones like the Samsung Galaxy S23 (Android 8 or newer).

It keeps **its own complete copy** of everything on the phone, so it works anywhere, even with no internet. Signed in with Google, it syncs with the shop computer and any other device through the shop's Google Drive, from anywhere with signal, and each is a full backup of the others. It has no test mode. It runs the same app as the Windows version, inside a small Android shell that adds:

- **Camera and gallery** for inspection photos and your logo
- **Saving files** (backups, spreadsheets) to *Downloads › Shop Invoices*
- **Email and text invoices from the business phone**: *Send → Email* opens your email app with the invoice PDF attached. *Send → Text message* opens Messages on the phone's own number with a picture of the invoice attached, which opens on any phone (or a PDF, or text only). The message is filled in, and you tap Send there.
- **Share PDF** on any invoice
- **Printing** through Android's print screen (it also has *Save as PDF*)
- **Mail, Messages and phone calls** open in the right app
- **The back button** closes pop-ups and goes back a screen
- **Saving as you go**: changes are written to the phone's storage, including when you switch apps

## Sign in with Google

On the first screen, tap **Sign in with Google**. If the app is already set up, go to **Settings → Google account**. Google's page opens in the phone's browser: choose the shop's Google account, tap **Allow**, then **Back to the app**. Everything from the shop computer comes over by itself.

After that, the phone and the computer stay in step through the shop's Google Drive. Changes go up a few seconds after you make them, and the phone catches up every minute and every time you open the app. Jobs written up with no signal send once the signal is back. The phone also backs itself up to Drive every day, and can save each finished invoice as a PDF. See [GOOGLE-SETUP.md](../GOOGLE-SETUP.md).

## Keeping your records safe

When the phone is signed in with Google, your Google Drive and every other device hold a full copy. If the phone is lost, install the app on a new one and tap Sign in with Google, and everything comes back. If you don't sign in:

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
