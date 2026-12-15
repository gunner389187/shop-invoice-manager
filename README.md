# Shop Invoice Manager

**Invoices, repair orders, inspections and service reminders for an independent auto repair shop.**
It runs on the shop computer, so there's no monthly fee and no internet needed. You can still look up any invoice from your phone.

![The Shop Invoice Manager home screen in light and dark mode](docs/screenshots/light-dark.png)

<p align="center">
  <a href="../../releases/latest"><b>⬇ Download for Windows or Android</b></a> &nbsp;·&nbsp;
  <a href="#how-a-job-flows-through-the-shop">See how it works</a> &nbsp;·&nbsp;
  <a href="#getting-started">Getting started</a>
</p>

---

## What it does, in one minute

| Feature | What it means for you |
|---|---|
| 🧭 **Made for beginners** | A step-by-step setup, a guided tour of your first repair order, a ? tip next to anything confusing, and a built-in Help & how-to page. |
| 🧾 **Write estimates and invoices** | Add labour, parts and fees. Tax, totals and profit work themselves out. |
| 🏷️ **Flat-rate services** | Save jobs you always charge one price for, like an oil change package or a tire swap, then add them in one tap. |
| 🔧 **Track every job** | Each job moves through Estimate → Approved → Working on it → Invoiced. A box at the top always shows the next step, and Home shows every job in the shop by stage. |
| 💾 **Saves as you go** | Repair orders save by themselves a moment after you type. Every invoice, customer and photo is kept on the device itself, so the app works with no internet. |
| 🔍 **Find anyone fast** | The search box at the top of every screen finds customers by name or phone, and vehicles by plate, VIN or invoice number. |
| ✅ **Do vehicle inspections** | Mark each item good, soon or now, add notes and photos, and turn problems into quote lines with one tap. |
| ✉️ **Email or text invoices** | Send a PDF invoice by email, or a text with the total. |
| 🔔 **Remind customers about service** | The app sees who's due for an oil change or other service and lists them for you. |
| 🎨 **Professional PDFs** | Eight invoice styles with your logo. |
| ☁️ **Online sync with a shop account** | Sign in on every computer and phone with one username and password. Each one keeps a full copy and stays in step over the internet, through your own free Google Firebase project. |
| 📁 **Google Drive** | A backup of everything in your Drive every day, and every finished invoice saved there as a PDF, filed by month. Restore on any device. |
| 📱 **Android app** | For the business phone, like a Samsung Galaxy S23. It keeps a full copy of every invoice, syncs online with your other devices, and texts or emails invoices from the business number. |
| 💾 **Your data stays yours** | Everything is stored on your own devices and in your own Firebase project, with an automatic backup every day. |
| 🧪 **Test mode** | Practise on made-up customers and invoices without touching real records. |

---

## How a job flows through the shop

### 1. A customer comes in

Search by name, phone number, plate or VIN. If they're new, add them and their vehicle in a few seconds. Enter the VIN and the app fills in the year, make and model.

![Customer page showing contact details, vehicles and service history](docs/screenshots/customer.png)

### 2. Write up the repair order

Tap **+ Service** for a flat-rate job, or add labour, parts and fees one by one. Your labour rate and parts markup fill in for you, and the tax is worked out automatically. Tap a step at the top to move the job from **Estimate** to **Approved** to **In progress**.

![A repair order with labour, parts and a flat-rate service](docs/screenshots/repair-order.png)

**Flat-rate services.** Many jobs have one set price. Save them once in **Settings → Flat-rate services**, with a price, a line about what's included, and your cost if you want to track profit. Then add one to any order in a single tap. The "what's included" line prints under it on the invoice.

<p>
  <img src="docs/screenshots/service-picker.png" width="49%" alt="Picking a saved flat-rate service on a repair order">
  <img src="docs/screenshots/settings-services.png" width="49%" alt="The Flat-rate services settings page">
</p>

### 3. Inspect the vehicle

Go through your checklist and mark each item **Good**, **Soon** or **Now**. Add a note or a photo. Tap **+ Quote** on anything that needs work and it's added to the estimate.

![Vehicle inspection with good, soon and now ratings](docs/screenshots/inspection.png)

### 4. Invoice, print and get paid

When the work is done, tap **Invoiced**. Print it, save it as a PDF, or email or text it straight to the customer. Record payments, including part payments. In Canada the choices are cash, debit, credit card, e-Transfer and cheque.

![List of invoices with paid and unpaid status](docs/screenshots/invoices.png)

### 5. Bring them back

The app checks past invoices and lists customers due for an oil change, tire rotation or other service. Send them a reminder with one tap.

![Service reminders list](docs/screenshots/reminders.png)

---

## Eight invoice styles

Pick a style for every invoice, or switch styles for a single invoice when you print it. Upload your logo and it appears on all of them.

![The eight invoice styles: Classic, Bold, Minimal, Work Order, Racing Stripe, Night Garage, Poster and Checkered](docs/screenshots/invoice-styles.png)

---

## Online sync

Create one **shop account**, then sign in on the Windows app, the Android app and any other computer. Each device keeps a complete copy of every invoice, customer, vehicle and photo, so it still works with no signal. Changes are shared over the internet within seconds.

Your records live in your **own free Google Firebase project**, which takes about 10 minutes to set up once. Step-by-step instructions are in **[CLOUD-SETUP.md](CLOUD-SETUP.md)**, and the app shows the same steps under *Settings → Account & online sync*.

## Google Drive

Connect the shop's Google account under *Settings → Google Drive*. The app saves a **backup of everything every day**, keeping the newest 30, and can save **a PDF of every finished invoice** into a folder per month. Any device can restore a backup. The app can only see the files it makes, never the rest of your Drive. Setup takes about 5 minutes once: see **[DRIVE-SETUP.md](DRIVE-SETUP.md)**.

## On your phone

**The Android app** (for phones like the Samsung Galaxy S23) is the whole shop in your pocket. It keeps its own complete copy of every invoice, customer and photo, so you can look anything up away from the shop, even with no internet.

- **Syncs online** with the shop computer and any other device signed in to the shop account, from anywhere with signal. Each one is a full backup of the others.
- **Texts invoices from the business number.** *Send → Text message* opens Messages with the PDF attached and the message filled in.
- **Emails invoices** the same way, through your email app.
- **Uses the camera** for inspection photos, and prints or shares a PDF of any invoice.
- **Handles a full shop's records**: tested with 5,000 invoices on the phone, and the app still opens in under half a second.

Download the APK from the [Releases page](../../releases/latest). There are install steps in [android/README.md](android/README.md).

**Other phones and tablets** can also:

- **Just look things up.** Turn on phone access in Settings and set a PIN. Then open the address it shows in the phone's browser while on the shop Wi-Fi. Nothing is stored on the phone.
- **Use the phone page.** It's the same app in a web page. It keeps its own copy and can sign in to the shop account to sync, like any other device.

![The app on a phone: home screen, a repair order and Settings](docs/screenshots/phone.png)

---

## Simple settings

Settings is a short menu in plain words. Each topic opens its own page:

- Shop details & logo
- Prices & taxes
- Flat-rate services
- How invoices look
- Email & text messages
- Service reminder rules
- Inspection checklist
- Phones & other computers
- Backups
- Light or dark screen
- Test mode

Rows that still need setting up are flagged, so you know where to start.

<p>
  <img src="docs/screenshots/settings.png" width="49%" alt="The Settings menu">
  <img src="docs/screenshots/settings-prices.png" width="49%" alt="The Prices and taxes settings page">
</p>

**Canada and the US are both supported.** Pick your province and GST, HST, PST or QST fill in automatically. Distances can be in kilometres or miles.

---

## Getting started

1. **Download** the latest Windows zip from the [Releases page](../../releases/latest).
2. **Unzip it.** Right-click the zip, choose **Extract All…**, and put the folder somewhere like Documents.
3. **Open `Shop Invoice Manager.exe`.** If Windows says *"Windows protected your PC"*, click **More info**, then **Run anyway**. The app isn't signed with a paid certificate yet.
4. **Fill in your shop details** on the welcome screen, then add your logo and taxes in **Settings**.

> 💡 **Just want to try it?** Go to **Settings → Test mode**. You'll get a practice copy full of made-up customers, vehicles and invoices. Emails and texts are only pretended, and your real records are never touched.

### Your data and backups

- Everything is saved on your computer in `%APPDATA%\Shop Invoice Manager\data\`.
- A backup is made automatically every day, and the last 30 are kept.
- Every so often, copy the backups folder to a USB stick or a cloud folder like OneDrive. **Settings → Backups** shows you where it is.

---

## For developers

<details>
<summary>Build it yourself, and how it's made</summary>

You'll need Node.js 20 or newer.

```bash
npm install
npm start              # run the desktop app
npm run server         # run without a window, e.g. on a spare mini PC
npm run build:phone    # build the single-file phone version into dist-mobile/
npm run dist           # build the Windows installer (run this on Windows)
npm run dist:zip       # build the portable Windows zip
npm run build:android-web   # put the app page into the Android project (then open android/ in Android Studio)
```

GitHub builds the **Android APK** automatically (see `.github/workflows/android.yml`). Every push makes one, and pushing a tag like `v1.9.0` adds it to that release.

**How it's made**

- **Electron** desktop shell that starts a small **Express** server on port 4100.
- **SQLite** through sql.js (WebAssembly), so there are no native modules to compile.
- Plain HTML, CSS and JavaScript in `public/`. The desktop window and phones load the same pages.
- The **phone version** is the same server code bundled with esbuild into a single HTML file, with data stored in IndexedDB.
- The **Android app** loads that page from inside the APK and adds a small JavaScript bridge (`window.AndroidApp`) for things a web page can't do on its own.
- **Online sync** uses the Firebase REST APIs directly (no SDK): Identity Toolkit for the shop account, and Firestore for records (`shops/{uid}/rows`), photos and shop settings. Every device keeps a full copy. Uploads go in batches of up to 400, and downloads page through records in time order. The most recent change wins. Invoice-number clashes are settled the same way on every device. Firestore security rules limit each account to its own records. Setup steps are in [CLOUD-SETUP.md](CLOUD-SETUP.md).
- **Google Drive** uses Google's sign-in for installed apps: the system browser, a one-time `127.0.0.1` address, PKCE, and only the `drive.file` permission. Calls go straight to the Drive v3 REST API with no SDK, using multipart uploads (resumable for files over 4 MB) and hidden `appProperties` tags to find folders and invoice PDFs again. The Android app makes invoice PDFs in a hidden web view.
- **Security:** requests from the shop computer itself are trusted. Every other device signs in with a PIN, stored as a salted scrypt hash. Email and Twilio passwords are encrypted with Windows DPAPI.
- **Outside services:** VIN lookup uses the free NHTSA vPIC service. Email goes through your own email account (SMTP), and texts go through Twilio.

| Folder | What's in it |
|---|---|
| `main.js` | Desktop window, tray icon and PDF rendering |
| `server/` | Database, API, sync, messaging, demo data for test mode |
| `public/` | The app's screens, styles, invoice styles and fonts |
| `mobile/` | The build script and stand-ins that turn the app into a single phone HTML file |
| `android/` | The Android app: a small Java shell that adds the camera, file saving, PDFs, printing and sharing |
| `.github/workflows/` | Builds the Android APK on GitHub |

</details>

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.
