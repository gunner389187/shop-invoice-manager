# Changelog

## 2.1.2 — Updates always show

- **Opening a new version takes over from the old one.** Closing the window keeps the app running near the clock, so phones can still sync. Before, opening a newly downloaded version just brought back the old copy that was still running, with the old look. Now the newer version closes the older one and starts by itself, within a couple of seconds. (Copies older than 2.1.2 can't do this yet: the new version explains how to quit the old one from the icon near the clock.)
- **Connection problems say why.** Instead of always saying “No internet connection”, the app now tells you if the device couldn’t find Google (no signal, data turned off for the app, or an ad blocker), couldn’t make a secure connection (usually the phone’s date and time), or Google was too slow, with the technical details at the end so testers can report them.
- **Email problems say why, and stay in History.** A failed email used to show only “failed”. Now the History under Send explains the reason in plain words, with a **Fix email settings** button. The most common one, Gmail refusing a normal password, says exactly how to make an app password. The spaces Google shows in app passwords are ignored, and port 465/587 security is set automatically.
- **No more old screens after an update.** The app now drops any screens Windows kept from the previous version, and always checks for the newest ones.

## 2.1.0 — Sign in with Google

**One sign-in does everything.** Sync, daily backups and invoice PDFs all run through the shop's own Google account and Google Drive. On every computer and phone, tap **Sign in with Google**, choose the shop's account and tap Allow. There are no usernames or passwords to make up, and no Firebase project to create.
- **Sync through Google Drive.** Each device keeps a full copy and shares its changes as small files in *Shop Invoice Manager › Sync*. The same rules as before apply: the newest change wins, invoice-number clashes are settled the same way on every device, and deletions and photos sync too. Every so often one device writes a summary and tidies old change files away.
- **A new device joins in one tap.** On the first screen, *Sign in with Google* brings over the shop's details and every invoice, then opens Home.
- **One Settings page.** *Settings → Google account* shows who's signed in, sync status (with *Sync now* and an on/off switch for this device), daily backups and invoice PDFs.
- **Private by design.** The shop's data lives only on its devices and in its own Google Drive. The app can only see the files it makes there.
- **Firebase removed.** The username and password shop account, and the Firebase setup, are gone.

Tested with three devices on one Google account: edits both ways, deletes, payments, offline changes, an invoice-number clash, the newest change winning, prices, photos, token renewal, Google hiccups, the tidy-up, a device joining afterwards, restoring a backup, and a 5,000-invoice shop copied to a new device with every total matching. An idle sync makes 3 small requests and uploads nothing.

## 2.0.0 — a new look, made for beginners

**A new design for both apps.** Every screen has been redone: warmer colours, bigger buttons and text, light and dark modes, and layouts made for each screen size.
- **Windows:** a clean sidebar with a **New repair order** button always at the top, grouped menus, and a search box across the top of every screen that finds customers, vehicles and invoices as you type. Use the arrow keys and Enter to open one.
- **Phone:** a title bar with search and help, and bottom tabs with a big round **+** for a new repair order. Less-used pages live under **More**. Pop-ups slide up from the bottom.
- **Home:** quick buttons (New repair order, Take a payment, Customers, Reminders), today's numbers, a board of every job in the shop by stage, and recent invoices.
- **Lists:** clear rows with colour-coded status. Filters use plain words: *Waiting approval*, *Being worked on*, *Still owing*, *Partly paid*, *Not paid*.

**The repair order screen, rebuilt.**
- A progress bar (Estimate → Approved → Working on it → Invoiced), and a **next step** box with one obvious button: *Customer approved*, *Start work*, *Finish & make invoice*, *Record payment*.
- Work and parts are now cards instead of a wide table, with labels that fit the line (*Hours* and *Rate / hr* for labour, *Price each* for parts).
- **Saves by itself.** Changes save a moment after you stop typing, and the top of the screen says *All changes saved*. Leaving the page saves anything still waiting.
- Totals and payments sit beside the job on a computer. On a phone, a bar pinned to the bottom shows the total and the next-step button.

**Beginner help everywhere.**
- **Guided first setup:** six short steps (new shop or sign in, shop details, logo, location and taxes, prices, done).
- **Guided tour of your first repair order:** a coach panel highlights what to tap and moves on by itself as you go, from New repair order to the payment. Start it at the end of setup, from the Getting started list, or from Help.
- **? tips** next to anything that might be confusing: odometer, what the customer said, line types, your cost, profit, payments, private notes and more.
- **Help & how-to** page with searchable answers to common questions, organised by topic.
- **Getting started** checklist on Home, with a progress bar.

**Your data, on your device.** Help and More show exactly what's saved on this computer or phone (invoices, customers, vehicles, photos and size), and on Windows, the folder it's in.

**Fixes found while testing every screen**
- Leaving setup half-way (for example with the phone's back button) left the menus hidden.
- The guided tour could stop with an error on pages where a step had nothing to point at.
- Labels added to the service reminder rule boxes for screen readers.
- Invoice badges now say *Partly paid* and *Not paid* everywhere, to match the filters.

## 1.12.0

**Google Drive.** Connect the shop's Google account under *Settings → Google Drive*, on both the Windows app and the Android app.
- **Daily backups to Drive.** Everything (invoices, customers, vehicles, photos and settings) goes into *Shop Invoice Manager › Backups* once a day, or whenever you tap *Back up now*. The newest 30 from each device are kept. Big backups use Google's resumable upload.
- **Restore from Drive on any device**, including a new phone or a replacement computer. The app keeps a copy of how things were first, then restarts on the backup. The device stays connected to Drive and stays signed in to online sync, which then brings back anything newer from your other devices.
- **Invoice PDFs to Drive.** Each finished invoice is saved as a PDF in *Shop Invoice Manager › Invoices › <month>*, named like *Invoice 1052 - John Smith.pdf*. When an invoice changes (a payment, a fixed line, a photo added to it) its PDF is updated, not duplicated. *Also save past invoices* catches up on older ones in the background. With online sync on, only one copy of each PDF is saved, whichever device gets there first.
- **Private by design.** The app only asks for access to the files it makes, never the rest of your Drive. Backups carry no passwords or sign-in tokens.
- **Plain messages** when Drive is full, Google access was removed, the Drive API isn't switched on, or there's no internet. Nothing is lost; it tries again.
- Setup steps are in [DRIVE-SETUP.md](DRIVE-SETUP.md). Your Google client details can be built into the apps through GitHub secrets.

**Fixes**
- Long email addresses on the account pages now wrap instead of crowding the status badge.

## 1.11.0

**Online sync with a shop account.** Create one account for the shop, then sign in on the Windows app, the Android app and any other computer. Each one keeps a complete copy of every invoice, customer, vehicle, photo and shop setting. Changes are shared over the internet within seconds, from anywhere with signal.
- **Your own Firebase project.** Records are stored in the shop's own free Google Firebase project, and security rules let each account see only its own records. The app walks you through setup, with a *Copy the rules* button, and [CLOUD-SETUP.md](CLOUD-SETUP.md) has the same steps. You can also build the Firebase details into the apps through GitHub secrets, so devices only need the username and password.
- **Sign in from the welcome screen.** A new phone or computer can tap *Sign in instead*, and everything comes over, including the shop details, logo, taxes and flat-rate services.
- **Works offline.** Changes wait while there's no signal and go up when it's back. *Settings → Account & online sync* shows when the device last synced, what's waiting, and any problem in plain words: a wrong password, no internet, a Firebase setup mistake or the free plan's daily limit. The sidebar shows the sync status at a glance.
- **Conflicts are settled the same way everywhere.** The newest change wins. If two devices make the same invoice number while offline, one keeps it and the other gets the next free number.
- **Big shops are fine.** A test shop with 5,000 invoices (parts, labour and payments, about 19,000 records) uploaded in batches, and a new device downloaded all of it with totals matching to the cent. Real speed depends on the internet connection. A sync with nothing new costs one read, so normal use stays far inside the free plan.
- **Wi-Fi pairing is retired.** Online sync replaces the 6-digit pairing, so a firewall or VPN on the shop computer can't block it any more. On Windows, *Look at invoices from a phone's browser* (a PIN on the shop Wi-Fi) is still there.

**Fixes and polish**
- Opening two pages quickly could show the older page. Pages now always show the one you opened last.
- The app icon was missing on the welcome screen of the Android app.
- Backup reminders and wording now reflect online sync.

## 1.10.4

**Fixes for phones that can't connect to the shop computer.**
- **The right address.** The pairing screen showed the first network address Windows listed. On many PCs that's a virtual adapter (VirtualBox, VMware, Hyper-V/WSL, Docker, Bluetooth, the Windows hotspot or a VPN), and a phone can never reach it. Now the real Wi-Fi or Ethernet address is shown first and virtual ones are left out. Any other real addresses are listed as alternatives.
- **"Can phones reach this computer?" check.** It's on *Settings → Phones & other computers* (Windows) and shows whether Windows treats the Wi-Fi as **Public**, which blocks phones, with a button to change it. It also shows whether **Windows Firewall** blocks the app, with a **Let phones through Windows Firewall** button that removes old block rules and allows the app on Private networks.
- **Messages that say what's wrong.** When the phone can't connect, it tells you whether the app isn't running on the computer, whether the address or network is wrong or blocked by the firewall or a VPN, or whether the address can't be found. The address and 6-digit code are also checked before trying.

## 1.10.3

**Fix: pairing with a new, empty shop computer reset the phone's shop details.** When syncing, a phone takes its shop settings (name, logo, taxes, rates, flat-rate services and invoice look) from the shop computer. If that computer had never been set up, the phone got the blank defaults ("My Auto Repair"). Now a computer with no customers or invoices that was never set up takes the shop details from the phone instead. After that, changes made on the computer reach the phone as before.

## 1.10.2

**Clearer invoices: parts and labour are separated.**
- **Grouped sections.** Every invoice style now groups lines into **Services**, **Labour**, **Parts** and **Shop supplies & fees**. Each section has its own column headings and a subtotal.
- **The right columns for each section.** Labour shows **hours × rate per hour**, and parts get a **Part #** column. A flat-rate service shows what it includes.
- **A breakdown by the totals.** Parts, labour, services and fees are listed before the subtotal and tax.
- **The old layout is still there.** To keep the order you entered with a type label on every line, choose it in *Settings → How invoices look → Lines on the invoice*.

**Fix: column headings disappeared on invoices made on a phone.** A phone-screen rule meant for the repair order editor also hid the invoice's headings. Headings also picked up the app's grey screen colour on some styles. Both are fixed.

**Fix: a long VIN overlapped the next box** on the Work Order style.

## 1.10.1

**Text the invoice as a picture.** On the Android app, texting a customer now attaches a picture of the invoice by default (one per page). Pictures arrive on any phone, while many carriers and iPhones won't take a PDF in a text. You can still choose *As a PDF* or *Text only*.

**Steadier sync on Android.** The Android app now connects to the shop computer itself, instead of going through its built-in browser. Newer Android versions can block a browser from talking to devices on the local Wi-Fi, so this keeps sync working. VIN lookups use the same route.

**Polish.**
- **Blank details in messages.** A sentence whose detail is missing is left out. With no shop phone set, "Questions? Call ." no longer appears.
- **Double full stop.** Shop names ending in a full stop no longer show "Ltd..".
- **Phone sync screen.** It explains that the phone and shop computer each keep a full copy, and backs each other up.
- **Can't reach the shop computer.** The message now says what to check.

## 1.10.0

**Sync between the PC and the Android app.** Both keep a complete copy of every invoice, customer, vehicle and photo, so each can be searched on its own, even with no internet, and each is a backup of the other.
- **Pairing:** pair once with a 6-digit code. The PC now shows its address right next to the code.
- **When it syncs:** every minute on the same Wi-Fi, and every time you open the app.
- **Working apart:** jobs written up while apart go across next time, and clashing invoice numbers are sorted out automatically.
- **Speed:** a new phone gets 8,000 invoices in about 5 seconds.
- **Naming:** the PC lists the phone by name, e.g. "Galaxy S23 (Android app)".

**Text and email invoices from the business phone.**
- *Send → Text message* opens the phone's Messages app (the business number) with the invoice PDF attached and the message filled in.
- *Send → Email* does the same with your email app, and only email apps are offered.
- Untick "Attach the invoice PDF" to send just the text.
- Every send is recorded in the invoice's history.

The Android app still has no test mode.

## 1.9.1

**Standalone Android app.** The Android app keeps everything on the phone. It has no syncing and no test mode, and nothing is sent anywhere unless you choose to.

**Backups on the phone.**
- **One file, photos included.** A backup now holds everything, photos too. *Send a backup…* hands it to Gmail, Google Drive or any other app.
- **Restoring is safe.** It checks the file first: a wrong file is refused and nothing changes. You can also roll back to any of the last 7 days.
- **Reminders.** The home screen and Settings remind you when a backup is more than two weeks old.

**Fixes.**
- **Lost changes on busy days (Windows and phone).** When many changes came in quickly, a save could start in the middle of a change. That save failed and undid the change being made. Saves now wait for each change to finish. The stress test found this: 5,000 invoices went in and 4,997 came back. Now all 5,000 do.
- **Order status saves straight away.** Tapping *Invoiced* (or any other step) on a repair order used to wait for you to press Save.
- **Unsaved edits are kept when you switch apps.** An open order's unsaved changes are saved when the phone switches to another app.
- **Settings in test mode (phone page).** Settings didn't open on the phone page while in test mode.
- **Shop name printed twice.** The Classic and Minimal invoices showed the shop name twice when there was no logo.
- **Shop phone number.** It's now formatted like (780) 555-0100.
- **Small screens.** Long email addresses, names and part descriptions no longer push the screen sideways, and the two-column rows in forms fit narrow pop-ups.
- **VIN lookup with no internet.** The message now says to check the connection or type the details in, instead of mentioning "this computer".

## 1.9.0

**Flat-rate services.** Save jobs you charge one set price for, like "Oil change package — $89.95", in *Settings → Flat-rate services*. Each one can have a line about what's included, whether it's taxed, and your cost for profit tracking. On any repair order, tap **+ Service** to add one, or add a one-off service. Services get their own total on orders, invoices, the home screen and the spreadsheet export.

**Android app.** A real Android app for phones like the Samsung Galaxy S23. It runs the full app and syncs with the shop computer, and it adds camera photos, emailing invoices with the PDF attached, *Share PDF*, printing, saving to *Downloads*, and the back button. GitHub builds the APK automatically.

**Fixes.** Building the phone version from a fresh copy of the project works again, because two missing build tools are now listed in package.json.

## 1.8.1

Payment choices now match your country. Canadian shops see cash, debit, credit card, e-Transfer and cheque.

## 1.8

**Simpler Settings.** Settings is now a short menu in three groups: Your shop, Customers and This computer. Each topic opens its own page with its own Save button, written in plain words.
- **Prices & taxes:** pick your province and the taxes fill in, with a one-line summary of what invoices will charge.
- **Email:** choose Gmail, Outlook, Microsoft 365 or Yahoo and the server settings fill in for you.
- **Message wording:** tap buttons like "Customer name" to drop details into a message.
- **Service reminders and the inspection checklist:** each is now a list you can add to and remove from, instead of a block of text.
- **Phones & other computers:** explains the two ways to use other devices, one at a time.

**Clearer menus and repair orders.** The menus have icons. On a repair order, the buttons say "Print or PDF" and "Email or text". The tax rate is tucked away because you rarely change it per order, and Delete is moved to the bottom so it's hard to hit by accident.

## 1.7

**Invoice styles.** Eight PDF looks: Classic, Bold, Minimal, Work Order, Racing Stripe, Night Garage, Poster and Checkered.
- Pick the shop default and upload your logo in **More → Settings → Invoice style & logo**. White borders are trimmed off the logo automatically.
- On any invoice, **Print / PDF** lets you switch styles for that one invoice and set the one you like as the default.
- Emailed and texted PDFs use the default style. Fonts are built in, so PDFs look the same on every computer and phone.

**Test mode.** A practice copy of the app filled with made-up customers, vehicles, invoices, open repair orders and due reminders.
- Start it from **More → Settings → Test mode**. A striped banner stays at the top while you're in it.
- Your real records are never touched. Emails and texts are only pretended: they show in the sent log marked "test mode" and nothing goes out. Sync is switched off.
- **Reset** brings back fresh demo data. **Exit** takes you back to your real records.
- On Windows the practice copy runs on the next port (4101) and keeps its data in the `test-mode` folder inside the data folder. On the phone it uses its own separate storage.

## 1.5

- **First-run setup:** a welcome screen asks for shop name, contact details, country/province and labour rate. A Getting started checklist then guides you through the rest.
- **Smarter search:** phone numbers match in any format ("604-555-0101", "(604) 555 0101" or just the last 4 digits). Plates match with or without spaces or dashes, and VINs match from any part. The same search box in **New repair order** finds the customer or the vehicle; pick the vehicle and the repair order starts. **Enter** picks the top result.
- **Duplicate warnings:** typing a phone, email, VIN or plate that's already on file warns you and offers the existing record.
- **Big shops:** lists page through any number of records with **Show more**. The dashboard and lists stay fast with tens of thousands of invoices, tested with 8,000 invoices and 1,500 customers.
- **Safer saving:** the database is written to disk at least every 2 seconds, even when the shop is busy.
- **Tidier records:** phone numbers are saved as (555) 214-0937, and VINs and plates in capitals. Customers and vehicles with no history can be deleted; those with invoices are protected.
- **Shortcuts:** **/** jumps to search, **Alt+N** starts a new repair order and **Ctrl+S** saves.

## 1.4 — Country settings

Under **Settings → Country & taxes**, choose **United States** or **Canada**.

- **Canada:** pick your province or territory to fill in its current general rates:
  - HST: ON 13%, NS 14%, NB / NL / PE 15%
  - GST 5% only: AB, NT, NU, YT
  - GST 5% plus a provincial tax: BC PST 7%, MB RST 7%, SK PST 6%, QC QST 9.975%
- **Kilometres:** the app switches to kilometres, and offers to convert your service reminder intervals.
- **Two taxes:** invoices show each tax on its own line, and you can choose whether the second tax applies to labour.
- **Tax number:** your GST/HST registration number prints under the shop details.
- **Existing invoices:** they keep the rates they were created with.
- **Spelling:** Canada shows "Labour".

Confirm the tax rules for your shop with your accountant.

## 1.3

- **Profit per job.** Enter your cost on each line; typing a part's cost fills its price using your default markup. The editor shows your cost, gross profit and margin, which never appear on customer copies. The dashboard shows profit for the month.
- **Email and text.** Use **Send** on any invoice or estimate. Email goes through your own email account (SMTP) with the PDF attached. Texts go through a Twilio account and contain a summary. Set both up under **Settings → Email & text**, where you can also send a test. Passwords are encrypted with Windows' per-user protection.
- **PDF download.** Available from the Send dialog.
- **Vehicle inspection.** Click **Start inspection** on a repair order and mark each item Good / Soon / Now / N/A with notes. **+ Quote** turns a flagged item into a line item. Flagged items print on the invoice. Edit the checklist in Settings.
- **Photos.** Add photos to a repair order; on a phone this opens the camera. Choose which photos print on the invoice. Photos sync between computers.
- **Service reminders.** The Reminders page lists customers due for services, based on when each service was last done here, the intervals in Settings, and how much each car is driven. You can text, email or mark as called. Each vehicle page shows its upcoming services.
- **VIN decode.** Paste a 17-character VIN in the vehicle form and the year, make, model, trim and engine fill in automatically, using the free NHTSA service. This needs internet.
