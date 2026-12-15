# Setting up Google Drive

Shop Invoice Manager can save two things to your Google Drive, on both the Windows app and the Android app:

- **A daily backup** of everything: invoices, customers, vehicles, photos and settings. The newest 30 backups from each device are kept. Any device can restore one, including a brand-new phone or computer.
- **A PDF of every finished invoice**, filed by month. If an invoice changes later (a payment comes in, or you fix a line), its PDF is updated rather than duplicated.

Everything goes in a **Shop Invoice Manager** folder in your Drive:

```
Shop Invoice Manager/
  Backups/     Shop backup 2026-12-14 09-30 - Windows PC.db
  Invoices/
    2026-12/   Invoice 1052 - John Smith.pdf
```

The app only asks for access to **the files and folders it makes itself**. It can't see or change anything else in your Drive. You can rename or move the folder in Drive; the app finds it again.

## Part 1: Google Cloud setup (once, about 5 minutes)

You need a free *OAuth client*, which tells Google that Shop Invoice Manager is allowed to ask for Drive access. Use the same Google Cloud project as your Firebase project if you set up online sync, or make a new one.

1. Go to **[console.cloud.google.com](https://console.cloud.google.com)** and pick your project at the top.
2. Open **APIs & Services → Library**. Search for **Google Drive API** and click **Enable**.
3. Open **Google Auth Platform** (search for it in the top bar) and click **Get started**.
   - Give the app a name, such as *AD Auto Care Invoices*, and pick your email address.
   - Choose **External**, add your contact email and finish.
4. Under **Audience**, click **Publish app**. Without this, Google stops the connection after 7 days. The app only uses the "files it made" permission, so Google doesn't need to review it.
5. Under **Clients**, click **Create client**.
   - Choose **Desktop app**, including for the Android app.
   - Give it any name and click **Create**.
   - Copy the **Client ID** and the **Client secret** somewhere safe. Google only shows the secret once.

## Part 2: Connect each device

1. Open **Settings → Google Drive**.
2. Under *Google Cloud setup*, paste the **Client ID** and **Client secret** and tap **Save**. You can skip this if they're built into your app (see below).
3. Tap **Connect Google Drive**. Google's page opens in your browser. Sign in with the shop's Google account and tap **Allow**.
   - If Google shows a warning that the app isn't verified, tap **Advanced**, then **Go to (your app name)**. This is your own app.
4. Go back to Shop Invoice Manager. It says **Connected to** your Google account.
   - On the phone, tap **Back to the app** on the page that opens.

Daily backups switch on straight away. To save invoices as PDFs, tick **Save each finished invoice to Google Drive as a PDF**. To also save invoices finished before you turned this on, tap **Also save past invoices**. That carries on in the background.

**With online sync on more than one device:** each device backs itself up. Only one copy of each invoice PDF is saved, by whichever device gets there first.

## Restoring

Open **Settings → Google Drive → Restore from Google Drive…**, pick a backup and tap **Restore**.

- The app keeps a copy of how things were first, then restarts on the restored data.
- The device stays connected to Google Drive and stays signed in to online sync.
- If online sync is on, anything newer from your other devices comes back automatically afterwards.

## Building the Google details into the apps (optional)

To skip pasting the Client ID on each device, add two repository secrets on GitHub (**Settings → Secrets and variables → Actions**):

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`

Then make a new release. You can also put them in `cloud-config.json`:

```
{ "googleClientId": "….apps.googleusercontent.com", "googleClientSecret": "GOCSPX-…" }
```

Google treats a desktop app's client secret as not truly secret, because it ships inside the app. What protects your Drive is that only someone who signs in to your Google account can connect.

## Good to know

- **Drive full:** the app says so and tries again later. Nothing is lost.
- **Access removed** (at myaccount.google.com → Security → Third-party apps): the app says Google Drive is disconnected. Tap **Connect** again.
- **Backups contain no passwords or sign-in tokens.** Restoring onto a new device asks you to sign in to online sync there, as normal.
- **Test mode** never touches Google Drive.
