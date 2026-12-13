# Script Lab Grok Bot Webhook

Script Lab sends an HTTPS POST to the configured Bot with `Authorization: Bearer <GROK_BOT_WEBHOOK_KEY>` and a small JSON body containing `jobId`, `callbackUrl`, and `payloadUrl`. Return HTTP 200 promptly after accepting the job. Use `jobId` to deduplicate webhook retries.

Before generating, fetch `payloadUrl` with the existing `X-Callback-Secret` header. Save the response to a file so the routine can read the complete JSON, including when a terminal output preview is shortened.

```bash
curl --fail --silent --show-error \
  -H "X-Callback-Secret: ${SCRIPT_LAB_CALLBACK_SECRET}" \
  "$payloadUrl" -o script-lab-payload.json
```

The file contains `{ jobId, params }` and may also include `callbackUrl`. Always keep the callback URL from the notification. Verify that the job ID matches the notification. Read `params.trend_references` and the selected examples before drafting, alongside the plan, original requirements, attachments and active constraints. Retry a transient fetch failure before generating. The payload stays available while the job is pending. A stopped, completed or failed job returns HTTP 410.

Send the completed result to the exact `callbackUrl` in the webhook notification with `Content-Type: application/json` and `X-Callback-Secret: <SCRIPT_LAB_CALLBACK_SECRET>`. A callback does not require a user session. A 422 means the result was invalid and can be corrected and sent again under the same job ID. A 200 acknowledges the callback, including retries for terminal jobs.

## Choose the workflow from `params.kind`

| Kind | When the site sends it | What the bot returns |
| --- | --- | --- |
| `rule_recommendation` | The user asks Grok for help choosing rules | A suggested set of rule changes |
| `script` | The user clicks the final **Confirm and generate** button after reviewing the rule summary | The existing `scripts` array, with storyboards and compliance results |

Accepting or rejecting a recommendation only updates or retains the choices on the page. Showing the rule summary also leaves generation pending on user confirmation. Wait for a new `script` notification with its own job ID before writing any scripts.

## Script callbacks

`params.kind` is `script`. The request carries the brand and product, creative plan, selected rules and constraints, selected examples and trends, and the ordered `params.items` to produce. Send one array entry per requested item using its exact `item_id`. Include the storyboard and combined compliance report within each generated script.

The confirmed request includes `params.original_requirements`, an array of the editor’s original messages in conversation order. `params.original_attachments` contains text attachments as `{ "message_index": 0, "name": "brief.txt", "content": "..." }`. The index is zero-based in `params.original_requirements`. Use the original text and attachments as context alongside `params.plan`. If the original messages conflict with the confirmed plan, follow the confirmed count, variables, constraints and requested items.

For job `a6499883-ae03-441b-aa6f-a592bd035904`, use item ID `a6499883-ae03-441b-aa6f-a592bd035904:1`, language `en-GB` and a 30-second storyboard. This example shows the structure. Replace the illustrative text and checks with the completed script's original English content before sending.

```json
{
  "jobId": "a6499883-ae03-441b-aa6f-a592bd035904",
  "status": "done",
  "scripts": [{
    "item_id": "a6499883-ae03-441b-aa6f-a592bd035904:1",
    "language": "en-GB",
    "title": "Wrong Bike, Same Red Cord",
    "trend_references_used": [],
    "copy": {
      "hook": "Hang on. That's not mine.",
      "body": "Ellie reaches towards a bike, stops, and spots the red cord on her own rear rack.",
      "cta": "See how Findhoo 200 fits."
    },
    "rationale": {
      "context": "A commuter pauses at a crowded station bike rack.",
      "proof": "Show the distinguishing detail and then the actual mounting position.",
      "check": "Confirm the handlebar fit before filming."
    },
    "storyboard": {
      "scenes": [{
        "startSeconds": 0,
        "endSeconds": 30,
        "visual": "Start wide on the bike racks, cut to the red cord, then show the mounting position.",
        "voiceover": "Hang on. That's not mine. There it is. See how Findhoo 200 fits.",
        "subtitle": "See how Findhoo 200 fits.",
        "visualPrompt": "9:16, natural daylight, wide station shot followed by close-ups.",
        "purpose": "Resolve the opening mix-up and demonstrate the installation."
      }]
    },
    "compliance": {
      "checks": [{
        "check_id": "installation-fit",
        "rule_id": null,
        "status": "needs_verification",
        "field_path": "storyboard.scenes[0].visual",
        "shot_no": 1,
        "note": "Confirm handlebar fit on the bike used on set.",
        "evidence_refs": []
      }]
    }
  }]
}
```

- Return exactly one script per requested item, with the exact `item_id`. Script Lab assigns the candidate ID, batch, revisions and report version.
- Use `params.items[].output_language` when supplied, otherwise follow the confirmed market and language. Write all generated text fields in that language as strings. UK uses English, with `language` set to `en-GB` or `en`. Omit `translation` and `subtitleTranslation`. Existing callbacks with legacy two-string pairs are accepted and use the first value.
- For each script, return `trend_references_used` as an array of `{ "title": "...", "url": "...", "reason": "..." }`. Copy the title and URL exactly from `params.trend_references` and explain which hook, visual device, pacing choice or other element the trend informed. Return `[]` when no trend was used. The Dashboard displays these references immediately before the compliance report.
- Script Lab copies the combination from the confirmed plan into the candidate. The confirmed-plan response does not need `used_elements`. For older requests without server-provided candidate elements, send `used_elements` as an array of `{ "dimension_code": "...", "value_code": "..." }` matching the given rules.
- Storyboard times are whole seconds. Start at zero, leave no gaps and end at the selected `LEN` duration, or 30 seconds when unspecified. Send an empty string for silent voiceover or omitted subtitles.
- Send one combined compliance report containing at least one check. Each `check_id` must be unique. Set `status` to `passed`, `failed`, `needs_verification` or `not_applicable`. Set `rule_id` to a provided active constraint ID or `null`. Use one-based `shot_no` or `null`. Include `field_path` as a string or `null`, a nonempty `note`, and an `evidence_refs` array.
- The callback also checks the configured prohibited terms. A format error returns 422 with the rejected field and, when applicable, the expected language or storyboard duration. Correct the same job and retry.

Failure example

```json
{
  "jobId": "bdacb284-3158-4a32-ab87-015d720f3512",
  "status": "failed",
  "scripts": [],
  "error": "The supplied source video was unavailable."
}
```

## Configuration

Apply `sql/script-lab/grok-jobs.sql` to `emw3_script_lab`, the shared Biceek workspace. Configure the same `GROK_BOT_WEBHOOK_URLS` and `GROK_BOT_WEBHOOK_KEY` on both app servers. Configure `SCRIPT_LAB_CALLBACK_SECRET` on the submission server and callback server. All Bots sign callbacks with that same secret. Keep these values out of browser bundles.

Set `GROK_BOT_WEBHOOK_URLS` to a JSON object keyed by the shared persona's database ID. Use `default` for scripts without a selected persona. An existing `GROK_BOT_WEBHOOK_URL` can still serve as the default during migration.

```dotenv
GROK_BOT_WEBHOOK_URLS='{"default":"https://bot.example.com/general","ellie-brooks":"https://bot.example.com/ellie"}'
```

Create Ellie’s Bot with the [Ellie Brooks instructions](./agents/ellie-brooks.md), then use its unique URL under `ellie-brooks`. Script Lab includes the selected profile as `params.persona` with `id`, `character` and `shoot`. A structured profile also includes `settings` with the introduction and the motivation, production and market adaptation tables. Use these current settings as the character reference. Each confirmed batch uses one persona, and each selected persona requires its own entry in the URL map.

The internal Dashboard polls `GET /api/script-lab/jobs/[id]` every five seconds while a Grok job is pending. Status access is limited to the account that submitted the job. Five minutes without a result triggers a retry message in the browser. A completed callback can still arrive after the browser stops waiting. Stopping a Grok batch suppresses its late results in Script Lab.

## Rule recommendation callbacks

Set `SCRIPT_LAB_GROK_PLAN_ORIGIN` to the origin that forwards Grok requests to your local Next.js preview. Use an HTTPS tunnel for the real Grok Bot or a loopback origin for a local test receiver. On the two hosted sites, use the exact callback and payload URLs supplied by the site that issued the recommendation. Both sites use the existing server-side Grok webhook and callback credentials. Both URLs in a recommendation notification include `mode=rule-recommendation`. For local testing, forward only the recommendation payload and callback routes.

The bot fetches `payloadUrl` with `X-Callback-Secret`. When `params.kind` is `rule_recommendation`, return rule changes only. POST to the supplied `callbackUrl` with the same secret. Use catalog IDs from the payload.

```json
{
  "jobId": "<jobId>",
  "status": "done",
  "recommendation": {
    "reply": "I recommend switching to the UK market.",
    "enableRuleIds": ["<UK rule ID>"],
    "disableRuleIds": ["<previous market rule ID>"]
  }
}
```

Both arrays are required and may be empty. Use the exact `id` from `params.catalog`, with no duplicates and no ID in both arrays. Recommend changes against `params.selectedRuleIds` and the rule IDs in `params.draft`. To replace a market, include the new market in `enableRuleIds` and the previous one in `disableRuleIds`. Include the optional integer `recommendation.count` only when the user requests a different script count. Keep the reply in the user’s language.

A successful recommendation callback returns HTTP 200 with `{"accepted":true}`. If the recommendation is invalid, correct it and retry the same job on HTTP 422. On failure, use `{"jobId":"<jobId>","status":"failed","error":"<reason>"}`. A recommendation job that has been closed or stopped returns HTTP 404. The existing script callback format above is unchanged.
