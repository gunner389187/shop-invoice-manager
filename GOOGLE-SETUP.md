# Sign in with Google: sync, backups and invoice PDFs

Shop Invoice Manager uses the shop's own Google account (a Gmail account works) for three things:

- **Sync.** Every computer and phone signed in with the same Google account keeps a complete copy of every invoice, customer, vehicle and photo. Changes are shared through the shop's Google Drive, usually within a minute, and each device still works with no internet.
- **A daily backup** of everything, in the shop's Drive. The newest 30 from each device are kept, and any device can restore one.
- **Invoice PDFs (optional).** Each finished invoice is saved to Drive, filed by month.

Everything goes in a **Shop Invoice Manager** folder in the shop's own Google Drive. The app can only see the files and folders it makes itself. It never sees the shop's email or anything else in their Drive. A free Google account has 15 GB of space, shared with Gmail and Google Photos, which is plenty for years of invoices.

## For each shop: just sign in

1. Install the app on the computer and the phone.
2. **First device:** set up the shop as usual. Then go to **Settings → Google account → Sign in with Google**.
3. **Every other device:** on the first screen, tap **Sign in with Google**.
4. Google's page opens. Choose the shop's Google account and tap **Allow**.
   - On a phone, tap **Back to the app** when it's done.

That's all. The new device brings over the shop's details and every invoice by itself, and all devices stay in step from then on.

## For the app's owner: one-time setup (about 5 minutes)

So that Google knows the app is allowed to ask for Drive access, the person who publishes the app creates a free **Client ID** once. Shops never see this.

1. Go to **[console.cloud.google.com](https://console.cloud.google.com)** and create a project (any name).
2. Open **APIs & Services → Library**, search for **Google Drive API** and click **Enable**.
3. Open **Google Auth Platform** and click **Get started**.
   - Give the app a name, such as *Shop Invoice Manager*, and pick your email.
   - Choose **External** and finish.
4. Under **Audience**, click **Publish app**. Without this, Google stops the connection after 7 days. The app only uses the "files it made" permission (`drive.file`), which Google doesn't treat as sensitive, so this doesn't need Google's full review.
5. Under **Clients**, click **Create client**, choose **Desktop app**, and click **Create**.
   - Choose Desktop app for the Android app too.
   - Copy the **Client ID** and **Client secret** right away. Google shows the secret only once.
6. In this GitHub repository, go to **Settings → Secrets and variables → Actions**. Add the secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then make a new release.

Every copy of the app built from then on has Google sign-in built in, so each shop only taps **Sign in with Google**.

(You can instead paste the Client ID and secret on each device, under *Settings → Google account → For the app's owner*. Building them in is simpler.)

## Good to know

- **Same thing changed on two devices:** the newest change wins, everywhere.
- **Two devices make the same invoice number while offline** (both make #1052): when they sync, one keeps 1052 and the other gets the next free number, the same on every device.
- **No internet:** everything keeps working, and changes send once you're back online. *Settings → Google account* shows when the device last synced and what's waiting.
- **Tidy Drive.** Sync stores small change files in *Shop Invoice Manager › Sync*. Every so often one device writes a summary and moves old change files to Drive's bin, so the folder doesn't keep growing.
- **Signing out** keeps everything on the device. It just stops syncing and backing up.
- **Restoring a backup** keeps the device signed in. Sync then brings back anything newer from the other devices.
- **Test mode** never touches Google.
- **Removing access:** a shop can remove the app's access at myaccount.google.com → Security → Third-party apps. The app then says Google is disconnected.
