# Shopper and wording-only usability checks

This protocol covers live-participant checks that are still pending for the local wording-only workshop-owner setup and real-phone shopper overlong-name recovery. **No participant sessions have been run for these checks; do not report them as passed.**

## Evidence status

- **Automated browser checks (not participant evidence).** Desktop and 390 × 844 viewport tests exercise the guided flow, read-only review, exact spelling and placement display, confirmation gating, stale approval invalidation, font loading, phone layout without horizontal overflow, preview-only results and the simulated callback harness. See [shopper fit checks](../tests/e2e/shopper-fit.spec.ts), [placement checks](../tests/e2e/shopper-placement.spec.ts), [confirmation checks](../tests/e2e/shopper-confirmation.spec.ts) and [submission checks](../tests/e2e/shopper-submission.spec.ts). Unit coverage is in [fit checks](../tests/shopper-fit.test.ts), [affected letters](../tests/shopper-letters.test.ts) and [submission helpers](../tests/shopper-submission.test.ts).
- **Simulated callback harness (not a live service).** The test-only fixture [`tests/fixtures/shopper-submission.html`](../tests/fixtures/shopper-submission.html) and [`shopper-submission.tsx`](../tests/fixtures/shopper-submission.tsx) injects synchronous, rejected and pending `onSubmit` callbacks. It verifies the callback API and immutable snapshot shape, not a storefront, network queue or real order.
- **Pending live participants.** Protocol A (unaided workshop owner wording-only setup) and Protocol B (real-phone shopper overlong-name recovery) have no recorded sessions. Record actual participant evidence below before claiming usability success.
- **Separate pending physical and workshop checks.** The guided fit check is digital geometry only. Actual-size printing, laser-software import, material/fixture clearance and registration on the physical part remain pending as recorded in the [acceptance report](acceptance.md) and [chainring reference](../references/chainring/README.md), where `verifiedAgainstPhysicalPart` remains `false`.
- **Future embed.** The local app runs offline and passes no `onSubmit` callback, so it only rehearses a preview-only result. Publishing, shared storage, a backend, storefront customer use and orders are not implemented. The optional callback and immutable snapshot are integration points for later host code, not a completed order system.

## Common facilitator setup

Complete this before either unaided task; do not demonstrate task steps while setting up.

- Choose a facilitator/observer and separate participants: a workshop owner who would author presets and a shopper who has a real phone and has not seen the app. Do not use the implementer as the participant.
- Start the local editor per the [README](../README.md#run-locally) at the bundled chainring example, or use an equivalent local build. No account, machine profile or publishing service is needed. Confirm bundled fonts have loaded before handing over the device.
- Use a fresh browser profile or clear app state so no earlier merchant draft, preview edit or undo history remains. Use synthetic names only; do not enter real customer data. Obtain consent before recording screen, audio or video.
- Keep the device in a normal orientation with browser zoom at 100%, notifications off and the on-screen keyboard available. Have a timer, note sheet and the neutral prompt card ready. Record device, browser, operating system and any accessibility settings.
- Read the neutral prompts printed in each protocol without adding UI directions. If a participant asks for help, use a neutral reply such as “Use whatever you can find in the app and tell me what you are thinking,” and record that help was requested. Set a time limit (for example 10 minutes per task), stop without coaching, and record an incomplete result rather than demonstrating the steps.
- Save each session's notes and any consented artifacts separately, without personal data. Reset to the specified starting state before the next participant. Never mark a participant check passed from an automated viewport or harness run.

## Protocol A — unaided workshop owner: wording-only preset setup

### Facilitator setup (before handing over)

- Open the editor on the bundled chainring example in a fresh profile. Leave the example design untouched and do not create a merchant draft or pre-open the Merchant tab.
- Decide whether the participant may consult the [editor guide](editor-guide.md); record whether it was available. The default unaided condition uses only the product UI and this neutral prompt.
- Keep these expected target values for scoring only; do not enter them for the participant:
  - One starting text caption from the example (`ALPINE`, curved up, radius 85 mm, position X 0 mm/Y −85 mm, text size 10 mm, letter spacing 0.4 mm).
  - **Required wording** enabled; **Maximum length** 6; allowed bundled fonts Inter and Oswald.
  - Customer permissions **Move**, **Rotate**, **Resize** and **Bend** all off; fixed artwork unchanged.
  - Finishes Satin silver and Black oxide; draft selected finish Satin silver.
  - No account, machine profile or publishing required; the design must remain usable offline.

### Neutral prompt (read once)

> Using this editor, set up the pictured chainring as a local merchant preset where a customer can personalize only the wording of the required caption. Limit names to 6 characters, allow Inter and Oswald, offer Satin silver and Black oxide finishes with Satin silver selected for the draft, and keep the caption's placement and fixed artwork locked. Save the merchant draft, then try the shopper preview and guided shopper flow with a name that fits. There is no publishing, account, or real order. Please think aloud and stop when you are done or if you cannot continue.

### Observable success criteria

- Merchant authoring starts from the existing design without losing calibration or geometry; the starting caption and fixed artwork remain separate.
- The starting caption has **Required wording** on, maximum length 6, allowed fonts Inter and Oswald, and all four customer permissions off. Fixed artwork (if present) remains fixed and cannot be changed by the shopper.
- Both finishes are offered and Satin silver is selected for the draft without publishing or saving a storefront listing.
- **Save merchant draft** produces a local `studio.merchant-draft.json` that reopens through **Open merchant file** with the wording rules, permissions, finishes, calibration, reference or photo and layer order intact.
- **Preview as shopper** opens locally, and **Try shopper flow** is reachable for the starting caption. Leaving and returning preserves the preview and leaves the merchant draft and personal undo/redo history untouched; no account or external service is needed.
- In the guided flow, a fitting name (for example `ALPINE`) reaches a ready fit check and allows **Review design**; the example-only card remains non-orderable. The participant can finish without facilitator assistance.

### Evidence to record

Record participant ID/role, date, device/OS/browser, guide availability, start/end time, completion status per criterion, first path through the UI, every error or recovery, think-aloud quotes, neutral prompts or help used, and whether any network/account step occurred. Keep the downloaded draft (or a field-by-field audit of permissions, caption rules, fonts, finishes, calibration and layer order) and consented screenshots/recordings. Note any wording in the guide or UI that the participant could not understand.

### Pending participant checks

- [ ] Workshop-owner wording-only setup sessions recorded: **0 so far — pending**. Suggested minimum three workshop owners; record the actual number and per-session results. Until then this remains a pending participant check.

## Protocol B — real phone shopper: overlong-name recovery

### Facilitator setup (separate from the unaided task)

- Prepare the same wording-only preset in a local file, with the caption `ALPINE` curved upward at radius 85 mm, X 0 mm/Y −85 mm, text size 10 mm, letter spacing 0.4 mm, **Required wording** on, maximum length 6, allowed fonts Inter and Oswald, all customer permissions off, finishes Satin silver and Black oxide, and Satin silver selected. This fixture can be created from Protocol A or supplied as a prepared file; it is setup, not a participant task.
- Use a **real phone**, not a desktop emulator or resized desktop window. Serve the local app to the phone by the facilitator's available local-network method (the repository has no hosted backend, account sync or publishing); confirm bundled fonts load on the phone. If the local app cannot be reached from the phone, record that setup blocker instead of claiming real-phone evidence.
- On the phone, open the prepared merchant draft, ensure **Draft selected finish** is Satin silver, open **Preview as shopper**, then open **Try shopper flow** so the participant starts on the guided edit screen. Confirm the **Name** field is blank, the original caption is visible in the clearly labelled **Example only / Not orderable** card, Satin silver is selected, the font is Inter, no font-loading notice is visible, and the page has no horizontal scrolling. Do not type a name.
- Confirm the phone is in portrait orientation with the on-screen keyboard available. Record the phone model, OS version, browser, viewport/keyboard behavior, zoom and starting screen.

### Neutral prompts

Read prompt 1, then wait for the participant to act and think aloud:

> This is a preview for a personalized item. Enter the name `ALPINE CLUB` for the engraving and continue as far as the preview allows. Tell me what you notice and what you would do next.

When the participant has observed the overlong state (or asks what to do next), read prompt 2:

> Now recover so the design can be reviewed and submitted. Use a shorter name of your choice that fits. Check what is shown, confirm if it is correct, and submit the preview. No real order will be placed.

Do not point to the error, the shorter-name advice, **Back to edit**, **Review design**, the confirmation checkbox or **Submit design**. If the participant waits, use a neutral cue such as “What do you see on screen?” and record it.

### Observable success criteria

- The guided flow opens on the real phone in portrait with the Name field blank, the example card labelled **Example only / Not orderable**, the selected finish and font visible or reachable by scrolling, no sideways page scrolling, and no clipping of the curved artwork.
- After entering `ALPINE CLUB`, the Name field retains the entire entered string and remains editable with the phone keyboard. The fit feedback explains that the name is too long and offers shorter-name advice; **Review design** and **Submit design** cannot be used. The preview keeps the last accepted wording without stale accepted wording being presented as current, and no submission occurs.
- The participant can recover unaided by editing or replacing the name with a shorter valid spelling that fits. Blank, invalid or still-overflowing attempts remain blocked without losing input; a valid name enables **Review design**.
- In review, the exact final spelling, millimetre placement, selected finish, font and curved artwork are visible; the confirmation checkbox starts unchecked and **Submit design** is disabled until it is checked. Checking and submitting shows the explicit preview-only result: **Preview only: no order was placed and nothing was sent.** No network order is placed.
- **Back to edit** preserves the final name, font, finish and placement, resets confirmation, and allows another review; the participant can complete the recovery without facilitator rescue. Record whether the participant needed to scroll, whether controls/keyboard were reachable, and any confusion about the example card, stale preview, length limit, confirmation or preview-only result.

### Evidence to record

Record phone model/OS/browser, orientation, viewport and keyboard behavior, participant ID/role/date, verbatim prompts and any neutral cues, timestamped actions, exact names entered, all feedback/error text observed, time from first overlong entry to a fitting recovery, whether the overlong input stayed editable, whether review details were legible/reachable, final preview-only result text, whether **Back to edit** retained values, observed horizontal scrolling/zoom issues, participant quotes/confusions and any facilitator help (ideally none). Keep consented screen recordings/screenshots and, where available, network/request observations showing no order request; do not record real personal names. Rate each criterion as observed pass/issue/not observed rather than inferring from viewport automation.

### Pending participant checks

- [ ] Real-phone shopper overlong-name recovery sessions recorded: **0 so far — pending**. Suggested minimum three phone shoppers on at least two real device/browser combinations; record actual devices and results. Automated 390 × 844 viewport checks and the simulated callback harness are not a substitute for real-phone participant checks.
- [ ] Confirm live participants can discover the overlong explanation, recover without coaching, review exact spelling/placement/finish, deliberately confirm, and understand the preview-only result.
- [ ] Confirm no real phone/participant session is reported until its evidence row is completed.

## Not covered by these protocols

- **Physical fit and workshop output.** Neither protocol verifies material clearance, actual-size printing, laser-software import, machine-field reach or physical registration. Follow the [placement sheet checks](editor-guide.md#print-a-placement-sheet) and keep the [acceptance report](acceptance.md) pending items separate from usability results.
- **Future embed and real orders.** The local app and test fixture validate the `GuidedShopper` `onSubmit` callback contract and frozen snapshot only. A storefront, backend, shared storage, publishing, accounts and real order submission remain future work; do not claim them from these participant or automated checks.
