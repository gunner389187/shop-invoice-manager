# Shop Invoice Manager

**Invoices, repair orders, inspections and service reminders for an independent auto repair shop.**
It runs on the shop computer, so there's no monthly fee and no internet needed. You can still look up any invoice from your phone.

![The Shop Invoice Manager home screen in light and dark mode](docs/screenshots/light-dark.png)

<p align="center">
  <a href="../../releases/latest"><b>⬇ Download for Windows</b></a> &nbsp;·&nbsp;
  <a href="#how-a-job-flows-through-the-shop">See how it works</a> &nbsp;·&nbsp;
  <a href="#getting-started">Getting started</a>
</p>

---

## What it does, in one minute

| Feature | What it means for you |
|---|---|
| 🧾 **Write estimates and invoices** | Add labour, parts and fees. Tax, totals and profit work themselves out. |
| 🔧 **Track every job** | Each job moves through Estimate → Approved → In progress → Invoiced, so you always know what's on the floor. |
| 🔍 **Find anyone fast** | One search box finds customers by name or phone, and vehicles by plate, VIN or invoice number. |
| ✅ **Do vehicle inspections** | Mark each item good, soon or now, add notes and photos, and turn problems into quote lines with one tap. |
| ✉️ **Email or text invoices** | Send a PDF invoice by email, or a text with the total. |
| 🔔 **Remind customers about service** | The app sees who's due for an oil change or other service and lists them for you. |
| 🎨 **Professional PDFs** | Eight invoice styles with your logo. |
| 📱 **Works on your phone** | Look up invoices from any phone on the shop Wi-Fi, or keep a full copy on the phone that syncs. |
| 💾 **Your data stays yours** | Everything is stored on your computer, with an automatic backup every day. |
| 🧪 **Test mode** | Practise on made-up customers and invoices without touching real records. |

---

## How a job flows through the shop

### 1. A customer comes in

Search by name, phone number, plate or VIN. If they're new, add them and their vehicle in a few seconds. Enter the VIN and the app fills in the year, make and model.

![Customer page showing contact details, vehicles and service history](docs/screenshots/customer.png)

### 2. Write up the repair order

Add labour, parts and fees. Your labour rate and parts markup fill in for you, and the tax is worked out automatically. Tap a step at the top to move the job from **Estimate** to **Approved** to **In progress**.

![A repair order with labour and parts lines](docs/screenshots/repair-order.png)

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

## On your phone

There are two ways to use it on a phone or tablet:

- **Just look things up.** Turn on phone access in Settings and set a PIN. Then open the address it shows in your phone's browser while on the shop Wi-Fi. Nothing is stored on the phone.
- **Keep a full copy.** The phone version keeps its own copy of everything, so it works without Wi-Fi. When it's back on the shop network, it swaps changes with the shop computer. A second computer at the front desk can do the same.

![The app on a phone: home screen, a repair order and Settings](docs/screenshots/phone.png)

---

## Simple settings

Settings is a short menu in plain words. Each topic opens its own page:

- Shop details & logo
- Prices & taxes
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
```

**How it's made**

- **Electron** desktop shell that starts a small **Express** server on port 4100.
- **SQLite** through sql.js (WebAssembly), so there are no native modules to compile.
- Plain HTML, CSS and JavaScript in `public/`. The desktop window and phones load the same pages.
- The **phone version** is the same server code bundled with esbuild into a single HTML file, with data stored in IndexedDB.
- **Sync** connects devices to one main computer. Devices pair with a 6-digit code, find each other with mDNS on the local network, and the most recent change wins.
- **Security:** requests from the shop computer itself are trusted. Every other device signs in with a PIN, stored as a salted scrypt hash. Email and Twilio passwords are encrypted with Windows DPAPI.
- **Outside services:** VIN lookup uses the free NHTSA vPIC service. Email goes through your own email account (SMTP), and texts go through Twilio.

| Folder | What's in it |
|---|---|
| `main.js` | Desktop window, tray icon and PDF rendering |
| `server/` | Database, API, sync, messaging, demo data for test mode |
| `public/` | The app's screens, styles, invoice styles and fonts |
| `mobile/` | The build script and stand-ins that turn the app into a single phone HTML file |

</details>

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.
