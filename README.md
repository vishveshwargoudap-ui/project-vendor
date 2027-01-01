# VendorSetu

A college prototype for a street vendor registry and support portal. Vendors can create a private account, save stall details, link a fictional registration and submit a demo application for review. The directory shows only stalls published by vendors with active, unexpired registrations.

**Use fictional details, sample documents and a unique demo password.** The default local demo uses private outboxes for sign-in email and record verification SMS. Officers can decide applications and issue demo registrations. Approval keeps the stall private. There is no live government connection.

## Run locally

### Prerequisites

- Use Node.js 22.13 or later, npm and a running standalone MongoDB server. The clean Windows check used Node.js 24.20.0 and MongoDB 8.3.8. The default database listens on `127.0.0.1:27017`.
- Use a private, writable project folder and a writable home directory. Keep the working copy, database and private uploads out of shared or synced folders. A clean copy includes `package-lock.json` and `.env.example`. Leave out `.env`, `node_modules`, generated files and backups.
- npm needs access to the package registry or a populated cache for the install. The browser tests use installed Chrome or Edge. No government account, SMS gateway, email credentials or map API key is needed.

### First start

In PowerShell, open the project folder. Check the service with `Get-Service MongoDB` if MongoDB was installed as a Windows service. If stopped, use Services or run `Start-Service MongoDB` in an elevated PowerShell. A manually started local `mongod` works too. On macOS or Linux start MongoDB locally and use `npm` in place of `npm.cmd`.

```powershell
node --version
npm.cmd ci
npm.cmd run demo:init
```

Initialization generates a private session secret and officer password in the ignored `.env`, plus a fictional `demo-files/sample-stall.pdf` for upload. It preserves existing files. Open `.env` locally to find the officer credentials. Keep the SMTP fields blank except for the port. Check that the database points to your local demo before seeding. Environment variables already set in the shell override the file.

```powershell
npm.cmd run demo:seed
npm.cmd start
```

Open [VendorSetu](http://127.0.0.1:3000/) and check [health](http://127.0.0.1:3000/health). Expect `{"status":"ok","database":"connected"}`. Stop the app with Ctrl+C. Use `npm.cmd run dev` for watch mode. Start only one server per port.

On a fresh database the seed creates one officer, three unclaimed records, three published fictional stalls with active records, six products and two example posts. It leaves existing accounts and decisions in place. The individual commands are `npm.cmd run seed:officer`, `npm.cmd run seed:records`, `npm.cmd run seed:stalls` and `npm.cmd run seed:schemes`. Use the combined command for the local demo guard.

### Five-minute walkthrough

Keep a second terminal open in the project folder. Use separate browser profiles for vendor and officer so their sessions stay independent.

| Time | Activity |
| --- | --- |
| 0–1 min | Open [Find vendors](http://127.0.0.1:3000/vendors?q=mango&area=Jayanagar). Check the single mango result at ₹120/kg. Manual area search works without location access. |
| 1–2 min | [Register](http://127.0.0.1:3000/register) as Nila Demo with `nila@example.com`, fictional mobile `9000000081` and a new demo password. Registration opens the dashboard. Start an application. |
| 2–3 min | Enter **Nila Demo Fruit**, **Fruit and vegetables**, **Jayanagar** and **Sample market gate**. Attach only `demo-files/sample-stall.pdf`. Review, consent, submit and note the pending reference. |
| 3–4 min | In the other browser, open [Officer sign in](http://127.0.0.1:3000/officer). Use the officer email and password from your local file. Run `npm.cmd run email:outbox` in the second terminal. Enter the matching code in the same officer browser, open the application and approve it. |
| 4–5 min | Refresh the vendor dashboard. Choose **View registration and demo ID**, download the **DEMO** ID and check the approval notification. The stall stays private until the vendor previews it and consents to publish. |

To try the separate linking flow, register a second fictional vendor and [link VS-0428](#link-a-fictional-registration) using the SMS outbox. Keep the first vendor's approved registration intact.

### Reset the fictional demo

**Reset removes every VendorSetu account, application, registration, shop, product, post, complaint, report, notice, session and code in the target demo.** Stop the app, [back up the data and documents](OPERATIONS.md#backup-and-restore), and check the database and officer credentials first. To add missing examples without clearing data, use `npm.cmd run demo:seed`.

```powershell
npm.cmd run demo:reset -- --confirm=vendorsetu_demo
npm.cmd start
```

The command needs development mode, the exact confirmation, valid officer settings and an explicit loopback URI ending in `/vendorsetu_demo`. It checks the connected database name, clears only the known app collections and reseeds. Other databases, unrelated collections, private uploads and `.env` remain untouched. Old uploads lose their in-app links and remain on disk. The steps run sequentially. After an interruption, inspect the target before retrying the reset or restoring a backup.

### Environment variables

| Setting | Local configuration and effect |
| --- | --- |
| `NODE_ENV` | `development` enables demo accounts and local outboxes. Automated suites set `test`. See [production HTTPS checks](OPERATIONS.md#local-security-and-storage) before considering other modes. |
| `MONGO_URI` | Defaults to `mongodb://127.0.0.1:27017/vendorsetu_demo` in the app. The combined seed and reset require this exact database on `127.0.0.1` or `localhost` with an explicit port. They reject credentials, extra hosts and URI options. |
| `PORT` | HTTP port on 127.0.0.1, default `3000`. Change the port in local URLs if occupied. |
| `PUBLIC_BASE_URL` | Leave blank for a QR URL on this computer and port. Production ID generation requires an HTTPS origin. |
| `SESSION_SECRET` | Generated by `demo:init`. Provide at least 32 random characters. In development a blank value generates a new key on each restart, invalidating sessions. |
| `OFFICER_EMAIL` | Defaults to `officer@example.com` in the template. Keep this set for automatic assignment to that seeded officer. |
| `OFFICER_PASSWORD` | Generated locally. Needed for officer seed and reset, optional during normal operation. A repeated seed cannot change an existing password. |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Leave all four blank for the local email outbox. Configuring them switches to external delivery. Partial settings can block sign-in. |
| `SMTP_PORT` | Defaults to `587`. Used only for SMTP. |
| `BROWSER_CHANNEL` | Optional test-process setting. Defaults to `chrome`. For Edge set `$env:BROWSER_CHANNEL = 'msedge'` in the test shell. |

See [testing](#tests) for repeatable checks and [local operations](OPERATIONS.md) for storage, recovery, mock integrations and remaining municipal requirements.

## Try it

1. Choose [Register as a vendor](http://127.0.0.1:3000/register). Try Meera Rao, meera@example.com, a fictional 10-digit Indian mobile number and a new password of at least 8 characters (up to 72 UTF-8 bytes). Email and mobile number must each be unique.
2. Fill in the stall name, hours and landmark in the private dashboard. Save, sign out and use [Vendor sign in](http://127.0.0.1:3000/login) to check that your details are still there.
3. Open [Find vendors](http://127.0.0.1:3000/vendors) and search by shop name, product, category or shared location. Use the demo stalls below to try the search without publishing your own shop.
4. Open [Help](http://127.0.0.1:3000/help) to ask an officer for help, find a public listing to report or browse common questions. [Schemes & announcements](http://127.0.0.1:3000/schemes) shows published demo entries.
5. Check [the health endpoint](http://127.0.0.1:3000/health). It returns HTTP 200 when the database answers a ping and 503 if the connection is unavailable.

### Try the directory in development

Set `NODE_ENV=development` in `.env` and run `npm.cmd run seed:stalls` against your local demo database. This adds three fictional stalls, each with two products and its own active registration. The command creates no sign-in accounts. Running it again preserves existing listings, visibility, stock and expiry.

- [Search for mango in Jayanagar](http://127.0.0.1:3000/vendors?q=mango&area=Jayanagar). Of the three samples, only Meera’s Fruit Cart matches. Mangoes cost ₹120 per kg. Select the shop name to see all its available products.
- Try [Drinks](http://127.0.0.1:3000/vendors?q=drinks) to match a category. **With available products** limits results to shops with at least one listed product available. Unavailable, zero-stock and private products stay hidden under either setting.
- [Try an unknown search](http://127.0.0.1:3000/vendors?q=unknown-sample-item) and select **Reset filters** to return to all published stalls. **Clear filters** is always beside the search button.
- **Directions** opens Google Maps at the confirmed public pin. If a vendor shares only a landmark, the link uses that landmark and optional area in Bengaluru. The area filter uses the selected directory area or falls back to the public landmark. Municipal addresses and wards stay private.

Search accepts up to 60 characters of literal text, one listed area and optional `availability=available`. Results show six shops per page, with up to three products on a card. Page links preserve filters. The server accepts page numbers 1 through 1000 and rejects repeated or unsupported parameters.

### Try the map and nearby search

1. Choose **Pinpoint my stall** on the vendor dashboard or open the [stall map](http://127.0.0.1:3000/shop#stall-pin). At the stall, choose **Use my current location** or tap the map to zoom in. Drag the pin to the exact spot. You can also enter fictional coordinates manually. Tick the confirmation box and choose **Confirm stall pin** to save it. The pin becomes visible only when the stall is eligible, published and sharing its location. **Remove pin** deletes it. Turning off the location checkbox in Stall details hides the pin, area, landmark and directions.
2. Open [Find vendors](http://127.0.0.1:3000/vendors). **Show on map** opens the matching numbered pin. Without a shared pin, a stall can still appear in the ordinary list. OpenStreetMap supplies map tiles over the network. The list and manual area search also work when tiles are unavailable.
3. Choose **Use my location** and deny access. Choose **Jayanagar** manually and search for **mango**. To test nearby results, simulate latitude `12.9291`, longitude `77.5831` in the browser and allow location access. With a 1 km radius, only Meera’s Fruit Cart among the samples appears, about 26 m away. Its fictional pin is at latitude `12.92928`, longitude `77.58325`.
4. Choose **Stop using location** to return to ordinary search. Changing the distance or turning pages while nearby search is active reuses the location in page memory. The site requests a location only on a button click.

The browser sends customer coordinates in the body of a read-only `POST /vendors/nearby` request. VendorSetu does not store them in URLs, sessions, browser storage or database records. The map fits the public pins on the current page. The server uses MongoDB’s `2dsphere` index on `publicPin` and `$geoNear` for straight-line distances of 1, 2, 5, 10 or 25 km. GeoJSON points use `[longitude, latitude]` order.

### Verify a vendor or officer sign-in

After the email and password check, both [vendors](http://127.0.0.1:3000/login) and [officers](http://127.0.0.1:3000/officer) must enter a six-digit code before opening their workspace. Registration still opens the new vendor account directly.

In development, leave the SMTP settings blank and run the following command from a second project terminal when the verification screen appears.

```powershell
npm.cmd run email:outbox
```

Enter the code for your email address in the same browser session. The newest code replaces the previous one and expires after five minutes or five wrong guesses. Each account can request five codes per 15 minutes, including resends. The separate `sms:outbox` command is for record linking only.

The demo outbox stores readable codes temporarily in the local MongoDB database. Keep that database private. Production requires SMTP delivery and disables the demo outbox. To enable real email, configure the sender settings in `.env` and restart. Use the sending service's SMTP credentials and an authorized sender address. Missing settings or failed delivery block sign-in.

### Manage a shop and products

1. From the vendor dashboard, open [My shop](http://127.0.0.1:3000/shop). Stall name, opening hours and business landmark are shared with the dashboard. These edits do not change an approved municipal registration.
2. Choose [Add product](http://127.0.0.1:3000/products/new). Try Mangoes in the Fruit category at ₹120 per kg with 24 selling units in stock. Enter up to two decimal places in rupees. The database stores integer paise.
3. Open [Manage products](http://127.0.0.1:3000/products) and choose **Edit** to adjust prices and availability. Leave stock blank for manual availability, or enter a whole number. Zero stock marks the product unavailable. You can mark it unavailable while retaining a positive stock count.
4. Choose **Keep private** to omit a product from the directory. **Delete** opens a confirmation screen. Canceling leaves the product unchanged.

Product photos accept one JPEG, PNG or WebP up to 2 MiB and 16 megapixels. The server resizes and re-encodes it as WebP without metadata and stores it with the product, separately from registration documents. Photos start private. A photo selected for sharing is public only while its product and shop are publicly visible.

### Preview, publish and hide a shop

1. Save a stall name in [My shop](http://127.0.0.1:3000/shop). Choose whether to show opening hours, a business landmark and its area. Use a public landmark and keep private addresses and contact details out of the listing and photos.
2. Open [Preview shop](http://127.0.0.1:3000/shop/preview). Only the owner can see this preview, even while an application is pending. It shows the selected stall details, available products marked for listing, prices, selling units and selected photos. Stock counts stay private.
3. Once a registration is active and unexpired, tick the consent box in the preview and choose **Publish shop**. Approval alone leaves a new stall hidden. Use **View public stall** to copy the link. Check it and the search results in a signed-out browser.
4. Choose **Hide shop** to withdraw consent. The stall disappears from search and its public page and photo links return 404 to visitors. Republishing uses the same link. Expiry or suspension also hides a listing immediately. If consent remains in place, the listing returns when the registration is active again.

### Link a fictional registration

In a local development database, set `NODE_ENV=development` in `.env` and run `npm.cmd run seed:records`. Repeating this command adds missing samples and preserves existing links.

| Registration | Mobile on file |
| --- | --- |
| VS-0428 | 9000000428 |
| VS-0531 | 9000000531 |
| VS-0612 | 9000000612 |

1. Sign in as a vendor. From the dashboard, choose [Link an existing record](http://127.0.0.1:3000/records/link).
2. Enter a sample mobile number and choose **Request code**. The page gives the same response for available, unknown and already claimed numbers.
3. In a second terminal in the project folder, run `npm.cmd run sms:outbox`. This development command displays active codes. The website has no route to read the outbox.
4. Enter the six digits in the requesting browser session and choose **Verify and link record**. The dashboard shows the linked reference. Each account can link one record.

The newest code for a record expires after five minutes or five failed attempts. Each vendor can make five requests per 15 minutes. The mock stores messages in the local development or test database with a TTL index. Use a private local database. Production disables the mock and both verification steps until an SMS provider is configured.

If the number changed, use [registration support](http://127.0.0.1:3000/records/support). When a demo officer is configured, the vendor can share their name and account email in that officer’s support queue. A support request cannot change the number or link a record.

### Submit a demo application

From the dashboard, choose **Start an application** or open [the application form](http://127.0.0.1:3000/applications/new) after signing in. Personal details come from the account. The stall name and location start with the saved profile values. Changes to an application stay separate from the profile.

1. Choose a trade and a sample ward. Describe the stall location in 3 to 140 characters. **Save draft** stores partial details and files for this vendor. Return via **Continue draft**.
2. Attach one to three fictional PDF, JPEG or PNG files up to 2 MiB each. Images are limited to 16 megapixels. Mark a saved document for removal and save or review to confirm the change.
3. Choose **Review application** to save and check the complete draft. Confirm consent and submit. The dashboard links to the pending status page and its unique reference. Repeated submissions return the same reference.

Multer limits the incoming batch. The server checks extensions, declared media types and file contents using Sharp and pdf-lib. These checks do not scan for malware. Use sample files only. Files have generated UUID names under `~/.vendorsetu/documents` in the server user's home directory. MongoDB stores the document metadata. Keep both locations together when moving a demo. Owners have access to their own documents. Assigned reviewers can download submitted files, with access paused while the vendor edits requested changes.

### Optional officer access

The combined demo seed already creates an officer. To add one separately, set `NODE_ENV=development`, `OFFICER_EMAIL` and a unique `OFFICER_PASSWORD` in `.env`. Run `npm.cmd run seed:officer` once. You can keep the password in a private password manager and clear the field until the next seed or reset. The seed leaves existing accounts unchanged and refuses to convert a vendor.

In development, new submissions are assigned to the existing officer matching `OFFICER_EMAIL`. If the configured officer is missing, the application stays unassigned. Officers can assign work through the website. To add an additional reviewer from the development terminal, replace the example reference and email with those of the pending application and seeded officer.

```powershell
npm.cmd run assign:reviewer -- VS-0123456789ABCDEF officer@example.com
```

### Review and decide

1. Open the [officer workspace](http://127.0.0.1:3000/admin) to see status counts for your assigned cases and unassigned submissions. Choose [Manage applications](http://127.0.0.1:3000/admin/applications) to filter by status, type, ward or assignment.
2. Assign an unassigned case to yourself or another officer. Transferring a pending case replaces the reviewer list. Only assigned officers can open the full review or make a decision.
3. Choose **Request changes** or **Reject** with a reason the vendor can read. The vendor can use **Edit and resubmit** after a change request. Resubmission keeps the same reference and reviewers. Rejection closes the application.
4. Choose **Approve** to issue a private demo registration. A matching mobile number alone cannot claim an existing registration. If a vendor linked a record after applying, request changes and ask them to resubmit as a renewal or correction.

Vendors can open one application at a time and view completed decisions under **Past applications**. **Renew registration** and **Correct details** prefill the linked record. Changes stay in the application until approval. Both actions preserve the registration number.

On startup, the app creates a unique index for open applications before removing the old one-application-per-owner index. Existing applications remain in place. Standalone MongoDB stores an approval in progress before writing the record. If interrupted, the assigned officer can choose **Resume approval**. Each registration tracks which applications it has already applied so a retry cannot duplicate a registration or overwrite a later correction.

### Schemes and announcements

1. In development, run `npm.cmd run seed:schemes` to add a registration walkthrough and a fictional workshop announcement. Repeating the command leaves edited or archived entries unchanged.
2. Sign in as an officer and choose [Manage schemes](http://127.0.0.1:3000/admin/schemes). Choose **New scheme or announcement**, select the type and enter a title, summary, source link and review date. Use a public HTTP or HTTPS link or the demo pages `/help`, `/vendors` and `/#how-it-works`. The review date cannot be in the future in India.
3. Save the draft, review its source and select **Publish**. All entries carry an example label. Avoid unsupported eligibility or payment claims. Edits to a published entry are public immediately.
4. **Archive** removes an entry from [the public page](http://127.0.0.1:3000/schemes). It remains in the officer workspace for editing and can be published again.

### Private notifications

Open [Notifications](http://127.0.0.1:3000/notifications) from the vendor or officer workspace. The badge shows the unread count. A notice links to the private application or support thread. Only the recipient can select **Mark as read**. Repeating this action preserves the first read time.

Vendors receive new approval, rejection and change-request notices for registrations, corrections and renewals. They also receive officer replies and complaint resolutions. A vendor's follow-up notifies the assigned officer. The inbox displays a short event title and reference. Private messages and decision reasons stay in the original thread or application.

On standalone MongoDB the decision or reply saves a pending notice in the same write. The inbox has a unique recipient and event ID index. Retrying delivery preserves the original notice and read state. If delivery is interrupted, opening the recipient's dashboard or inbox finishes it. Earlier decisions made before this feature was added are not backfilled.

### Private complaints

1. Sign in as a vendor and open [New complaint](http://127.0.0.1:3000/complaints/new). Enter a topic and message using fictional details. [My complaints](http://127.0.0.1:3000/complaints/mine) lists your references, status and last update.
2. As an officer, open [Manage complaints](http://127.0.0.1:3000/admin/complaints). In development, new complaints go to the officer configured by `OFFICER_EMAIL` when that account exists. Otherwise the queue shows only the reference and date until an officer selects **Assign to me**. Only the owner and assigned officer can read or reply to a thread.
3. New complaints start **Open**. **Send reply** from the officer changes the status to **In progress**. The vendor can reply in the same conversation. **Resolve complaint** opens a separate screen for the final message. The vendor can read that message in the closed thread. A stale form cannot overwrite or close a conversation after a new reply.

### Public listing reports

1. Open [Find vendors](http://127.0.0.1:3000/vendors), choose a stall and select **Report this listing**. Anyone can report a public listing. The form uses only the public listing ID and name and asks for an issue and description. It provides no access to private records or complaint threads.
2. An officer opens [Listing reports](http://127.0.0.1:3000/admin/reports), checks the public listing and records a decision and reason. A pending or dismissed report leaves visibility unchanged. **Hide listing from the directory** blocks public search, pins, profiles and public photos while preserving vendor consent and the municipal record.
3. To reverse a restriction, select **Listing hidden**, open the report and choose **Lift restriction** with a reason. The stall returns only if the owner still shares it and the registration remains eligible.

Report submissions use a session CSRF token, a hidden spam field and a limit of five attempts per IP address per 15 minutes per server process. Identical pending reports for a stall are combined. The officer queue keeps the decision, reason, officer ID and date.

### Find a reference and print an ID

Sign in as the vendor and use **Find a reference** on the dashboard or open [reference lookup](http://127.0.0.1:3000/applications/lookup). Enter an application reference or a linked registration number. The application page shows the dated timeline, officer feedback and any available resubmission action.

Open [My registration](http://127.0.0.1:3000/records/me) to see the registered details and download a printable **DEMO** ID. Print the single-page PDF at actual size. The demo term is 365 days from registration or linking. Approval of a renewal adds 365 days from the later of approval or current expiry. A correction leaves expiry unchanged.

The QR contains a random verification URL. Its public page displays only the current status and expiry. Local QR links point to this computer. Open the decoded URL here. A phone's loopback address points to the phone itself.

## Request flow

- `app.js` sets up Express, loads local settings and waits for `config/db.js` before listening on loopback.
- `routes/public.js` maps GET requests to `controllers/portal.js`. EJS renders the pages in `views/` with shared navigation and footer partials. `middleware/errors.js` handles errors and missing routes.
- `public/` contains CSS, images and the mobile navigation script. Fonts are served locally from the installed Fontsource packages.
- `POST /shop/publish` and `POST /shop/hide` use the signed-in vendor's shop. `GET /vendors`, `GET /vendors/:publicId` and public photo requests use the same eligibility query and field allowlist in `services/directory.js`. The public URL uses a random identifier. Search only matches shared fields. Account, application and registration details stay private.
- `routes/account.js` and `controllers/accounts.js` handle registration, sign-in and the dashboard. The server creates a vendor user with a bcrypt password hash and one hidden stall. Authenticated sessions rotate on sign-in and are removed on sign-out.
- `routes/shop.js` and `controllers/shop.js` load the vendor profile through the signed-in account. Product creation uses that profile ID. Edit and delete writes require the same vendor ID, product ID and current version. Each form requires a CSRF token.
- `POST /applications/draft` and `POST /applications/review` save the vendor's versioned draft or requested changes. The review page sends the application ID, version, consent and CSRF token to `POST /applications`. The server redirects to `GET /applications/:reference` after submission.
- `GET /admin/applications/:reference` opens an assigned review. Its `/assign` and `/decision` POST routes check the officer session, CSRF token and current version. Decisions record the reviewer, timestamp, previous status and reason in the application history.
- `GET /applications/:id` accepts a database ID or application reference and scopes the query to the signed-in owner or assigned reviewer. `GET /records/me` and `GET /records/me/id.pdf` use the current vendor account only. `GET /verify/:token` runs without session middleware and reads only expiry from a matching linked registration.
- `POST /records/link/request` takes a mobile number and sends a demo code only to the matching unclaimed record's stored number. `POST /records/link/verify` accepts the code. One conditional MongoDB update checks the challenge, ownership, expiry and attempts, links the record and removes the challenge. `GET /records/support` and `POST /records/support` handle changed-number help.
- `config/session.js` uses MongoDB for two-hour sessions. `middleware/access.js` loads the signed-in user, checks roles and CSRF tokens, and looks up stall ownership from the account. Profile edits accept stall name, hours and landmark. The shop form also accepts a directory area and sharing preferences. Ten failed registration or login attempts in 15 minutes trigger a temporary limit per IP.

## Tests

Start MongoDB on `127.0.0.1:27017`. Install Chrome or set `$env:BROWSER_CHANNEL = 'msedge'` to use installed Edge. Each suite starts its own HTTP server on a temporary port.

```powershell
npm.cmd test
npm.cmd run test:browser
npm.cmd run test:verify
```

- `test` runs the Node and Supertest checks with separate vendor, officer and visitor cookie jars. They cover authentication, expiry, permissions, application review, linked records, file access, products, search, publication, complaints and notifications.
- `test:browser` uses Playwright Core to exercise mobile layouts, keyboard navigation and the vendor and officer workflows. It also downloads a demo ID, decodes its QR code and opens the verification page signed out. Mobile screenshots go to `test-results/`.
- `test:verify` runs both suites twice. Each round creates fresh databases and seeds its own fictional fixtures. There is no separate development seed step. A read-only check compares the local `vendorsetu_demo` collection names and document IDs before and after each round. It fails if a collection or ID disappears, including through normal TTL expiry of a session or code. Use a quiet development database for this check.

Tests use temporary document folders and isolated local MongoDB databases. Setup generates a unique `vendorsetu_test_` name with 24 hexadecimal characters. Cleanup requires test mode and an exact match between that name and the connected database. Rejection tests use a stub. See [the verification report](TEST-REPORT.md) for the commands, results and limits of the checks.
