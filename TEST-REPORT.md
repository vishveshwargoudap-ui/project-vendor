# VendorSetu verification, 2 January 2027

## Clean-copy rehearsal

The latest `npm.cmd run test:verify` exited with code 0. Each round ran all 53 server checks and the Chrome workflow. The three added checks cover the reset guard, production HTTPS and cookie settings, and unexpected error handling.

| Round | Server checks | Server time | Chrome workflow | Chrome time | Isolated demo IDs retained |
| --- | ---: | ---: | ---: | ---: | ---: |
| First seed | 53/53 | 16,402.7157 ms | 1/1 | 24,542.8126 ms | 19/19 |
| Fresh seed | 53/53 | 15,088.3409 ms | 1/1 | 23,587.4483 ms | 19/19 |

The first attempt passed 53 server checks per round but Chrome exited on launch both times with `DevTools remote debugging requires a non-default data directory`. The temporary Windows `USERPROFILE` override used to isolate private uploads was removed for the test command. Both rounds then passed using Playwright's temporary browser profiles and the suites' temporary upload folders.

### Rehearsal results

- Copied source, templates and lockfile into a fresh directory without `.env`, installed modules or uploads. `npm.cmd ci` installed 219 packages. `npm.cmd run demo:init` generated private credentials and a sample PDF and preserved both on the second run.
- The local app and standalone MongoDB used separate temporary ports and an isolated server home. `npm.cmd run demo:seed` created the expected fixtures. A second seed added zero entries. `npm.cmd start` served a healthy loopback endpoint.
- Used the generated PDF to submit a fictional application. Verified assigned download, officer approval, printable ID, mock email OTP, mock SMS linking of VS-0428, directory search and denial of private files to other accounts. No identity documents, external messages or municipal credentials were used.
- Stopped both temporary processes and backed up the dedicated database directory and uploaded documents. Restored into fresh directories, signed in and confirmed the approved application. The officer received the original PDF byte for byte. The visitor received 404. The optional shared-service `mongodump` and `mongorestore` procedure was documented separately. Those tools were unavailable here.
- The reset refused missing confirmation. `npm.cmd run demo:reset -- --confirm=vendorsetu_demo` ran only on the temporary MongoDB instance. The reset recreated 18 fixture documents, preserved a control record in an unrelated collection and left a second database and the private files intact. The verification inventory included that control record.
- A separate read-only comparison found all 32 original IDs in the 12 collections of the working development database. The working `.env` was left in place.

## Earlier test coverage run

Both rounds passed. Each ran 50 server and database checks and one Chrome workflow. Neither round had failures, cancellations, skips or pending tests. The verification command exited with code 0.

### Reproduce the run

The run used Windows, Node.js 24.20.0, MongoDB 8.3.8 and installed Chrome 159.0.8154.113. From the project folder, run `npm.cmd run test:verify`. The command used here also saved the terminal output in the existing local results folder.

```powershell
npm.cmd run test:verify 2>&1 | Tee-Object -FilePath test-results/verification.log
```

The runner launched `node --test tests/*.test.js` and `node --test tests/browser.js` twice. Each process started with fresh isolated databases. Each suite created its own fixtures, including fictional stalls, products, accounts and municipal records as needed. The isolation and browser tests both required the stall seed to insert three stalls.

| Round | Server checks | Server time | Chrome workflow | Chrome time | Development IDs retained |
| --- | ---: | ---: | ---: | ---: | ---: |
| First seed | 50/50 | 14,938.4861 ms | 1/1 | 24,019.7303 ms | 32/32 |
| Fresh seed | 50/50 | 16,014.518 ms | 1/1 | 25,549.7387 ms | 32/32 |

### Failures found while adding tests

1. `node --test tests/isolation.test.js tests/records.test.js` passed 5 of 6 checks on its first run. The new session isolation test failed at sign-in with `expected 303 "See Other", got 403 "Forbidden"`. Supertest created the POST before the agent received the cookie from the form GET. Fetching the form and CSRF token first fixed the setup. The targeted rerun passed 6/6.
2. `npm.cmd run test:browser` failed its first run with `strict mode violation: locator('.brand') resolved to 2 elements`. Both the header and footer had that class. The focus check now uses the accessible name `VendorSetu home`. The rerun passed 1/1.

Both fixes were in the tests. No application behavior changed.

## What the tests verified

- Separate Supertest agents exercised vendor, officer and visitor sessions. A submitted role or user ID could not grant officer privileges. Expiring one officer session blocked private complaint reads, replies, downloads, previews and thumbnails. The vendor retained access. Unrelated accounts could not read the thread or files.
- Oversized uploads failed. Concurrent application submissions returned one pending reference. Expired and reused codes failed. Requested changes could be corrected and resubmitted. Repeated approval issued one municipal record. Renewals and corrections updated the existing record after approval.
- Another vendor could not edit or delete a product. Search excluded hidden and expired stalls and unavailable products. Hiding a stall removed it from search and its direct URL.
- Chrome checked public pages at 13 widths from 320 to 1440 CSS pixels and private workflows at selected widths including 320 and 390. Keyboard checks covered the skip link, forward and reverse tab order, visible focus, menu expansion and Escape, FAQ, search filters, password visibility and OTP submission. Visual inspection of `home-320.png`, `login-focus-320.png` and `search-390.png` in `test-results/` found no clipping or overlaps.

## Database safety and limits

Cleanup requires test mode and the exact generated database name. Stub checks rejected missing, malformed, development, production and switched targets before any drop. A final local inventory found zero databases matching the generated test naming pattern.

Read-only comparisons found every original document ID in the same development collection after both rounds. All 12 collections remained. The 32 records included 7 municipal records, 7 vendor profiles, 7 products, 4 users, 3 applications, 3 schemes and 1 complaint. The check compares IDs at the boundaries of each round. It does not audit field changes or temporary deletions followed by reinsertion of the same ID.

The browser ran at simulated viewport sizes. Physical phones, screen readers and other browser engines remain untested. Email and SMS used test delivery, map tiles were stubbed and locations were simulated.
