# Setting up online sync

Online sync keeps every computer and phone that runs Shop Invoice Manager in step over the internet. Each one keeps a complete copy of every invoice, customer, vehicle and photo, so it still works with no signal, and each one is a backup of the others.

Your records are stored in **your own Google Firebase project**, under one shop account. Only devices signed in to that account can read them. The free plan (Spark) is enough for one shop, and you don't need a credit card.

Setup has two parts. You do the first part once, on a computer. The second part takes a minute on each device.

## Part 1: Create your Firebase project (once, about 10 minutes)

1. Go to **[console.firebase.google.com](https://console.firebase.google.com)** and sign in with a Google account. The shop's Gmail is a good choice.
2. Click **Create a project**. Give it a name, such as *AD Auto Care*. Google Analytics isn't needed, so you can turn it off. Click through to finish.
3. In the menu on the left, open **Security → Authentication** (in older layouts, **Build → Authentication**) and click **Get started**. On the **Sign-in method** tab, click **Email/Password**, switch on the first option (*Email/Password*), and click **Save**.
4. Open **Databases & Storage → Firestore** (in older layouts, **Build → Firestore Database**) and click **Create database**.
   - Pick a location close to you. For Alberta, choose a *northamerica* location. You can't change the location later.
   - Choose **Start in production mode**.
5. In Firestore, open the **Rules** tab and replace everything there with the rules below. Click **Publish**. These rules make sure each shop account can only read and write its own records.

   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /shops/{uid}/{document=**} {
         allow read, write: if request.auth != null && request.auth.uid == uid;
       }
     }
   }
   ```

   The app has a **Copy the rules** button, so you don't have to type them.
6. Click the gear icon (top left), then **Project settings**. On the **General** tab, note the **Project ID** and the **Web API key**.
   - If it says there's no Web API key yet, click the **</>** (Web) button further down that page. Add a web app with any nickname, then look again.

The Web API key only tells the app which project to use. It isn't a password: the security rules above and the shop account's password are what protect your data.

## Part 2: Sign in on each device

**On the first device** (the computer that already has your invoices):

1. Open **Settings → Account & online sync**.
2. Paste the **Web API key** and **Project ID**, then click **Connect**.
3. Choose **Create the shop account**. Enter a username or email and a password (at least 8 characters).
   - Use an **email** if you can. Then *Forgot password?* can send you a reset link. A plain username works too, but a forgotten password can then only be reset in the Firebase console (*Authentication → Users*).
4. Everything uploads. A large shop's first upload takes a few seconds.

**On every other computer and phone:**

1. Install the app. On the welcome screen, tap **Sign in instead**. On a device that's already set up, open **Settings → Account & online sync**.
2. Paste the same **Web API key** and **Project ID** and tap **Connect**.
3. Sign in with the shop account. Everything downloads, including the shop details, logo, taxes, rates and flat-rate services.

From then on, changes go up a few seconds after you make them and come down within a minute. The phone also catches up every time you open the app.

## Skipping the Firebase step on each device (optional)

You can build your Firebase details into the apps, so each device only asks for the username and password. In the GitHub repository:

1. Go to **Settings → Secrets and variables → Actions → New repository secret**.
2. Add a secret named `CLOUD_API_KEY` holding the Web API key.
3. Add a secret named `CLOUD_PROJECT_ID` holding the Project ID.
4. Make a new release, or run the *Android app* and *Windows app* workflows. The new downloads have the details built in.

Alternatively, commit a `cloud-config.json` file to the top folder of the repository: `{"apiKey": "AIza…", "projectId": "your-project-id"}`.

## Good to know

- **Same record changed on two devices:** the most recent change wins, on every device.
- **Two devices make the same invoice number while offline** (for example, both make #1052): when they sync, one invoice keeps 1052 and the other gets the next free number. Every device ends up agreeing.
- **Deleting** a customer, vehicle or open repair order on one device deletes it everywhere.
- **No internet:** everything keeps working and changes wait. The account page shows *Offline* and how many changes are waiting. They send automatically once you're back online.
- **Free plan limits:** about 20,000 changes uploaded and 50,000 records read per day. Day-to-day work uses a small fraction of that. A very large shop's first upload might reach the limit. If it does, the app says so, and the rest goes up automatically the next day. Nothing is lost.
- **Photos** are synced too. Each photo can be up to about 900 KB after the app shrinks it, which is plenty for an inspection photo.
- **Signing out** keeps everything on that device. It just stops getting changes until you sign in again.
- **Test mode** never syncs, so practice data never reaches your account.
- **Phone browser access** (Settings → *Look at invoices from a phone's browser*, on Windows) still works on the shop Wi-Fi with a PIN, for a quick look from any phone without installing anything.
