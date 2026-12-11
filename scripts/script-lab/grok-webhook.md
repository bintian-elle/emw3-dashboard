# Script Lab Grok Bot Webhook

Script Lab sends an HTTPS POST to the configured Bot with `Authorization: Bearer <GROK_BOT_WEBHOOK_KEY>` and a JSON body containing `jobId`, `callbackUrl`, and `params`. Return HTTP 200 promptly after accepting the job. Use `jobId` to deduplicate webhook retries.

Send the completed result to `https://public.emw3-dashboard.win/api/script-lab/callback` with `Content-Type: application/json` and `X-Callback-Secret: <SCRIPT_LAB_CALLBACK_SECRET>`. A callback does not require a user session. A 422 means the result was invalid and can be corrected and sent again under the same job ID. A 200 acknowledges the callback, including retries for terminal jobs.

## Script callbacks

`params.kind` is `script`. The request carries the brand and product, creative plan, selected rules and constraints, selected examples and trends, and the ordered `params.items` to produce. Send one array entry per requested item using its exact `item_id`. Include the storyboard and combined compliance report within each generated script.

The confirmed request includes `params.original_requirements`, an array of the editor’s original messages in conversation order. `params.original_attachments` contains text attachments as `{ "message_index": 0, "name": "brief.txt", "content": "..." }`. The index is zero-based in `params.original_requirements`. Use the original text and attachments as context alongside `params.plan`. If the original messages conflict with the confirmed plan, follow the confirmed count, variables, constraints and requested items.

```json
{
  "jobId": "bdacb284-3158-4a32-ab87-015d720f3512",
  "status": "done",
  "scripts": [
    {
      "item_id": "bdacb284-3158-4a32-ab87-015d720f3512:1",
      "title": ["Where is it mounted?", "它装在哪儿？"],
      "language": "de",
      "copy": {
        "hook": ["Siehst du, wo es sitzt?", "你能看出它装在哪儿吗？"],
        "body": ["Ich nehme die Lenkerkappe ab und zeige dir den Findhoo 200.", "我打开车把端盖，给你看 Findhoo 200。"],
        "cta": ["Sieh dir die Montage an.", "看看怎么安装。"]
      },
      "rationale": {
        "context": ["A rider pauses beside a bicycle before commuting.", "通勤者出发前在车旁停下。"],
        "proof": ["Reveal the actual mounting position.", "拍出实际的安装位置。"],
        "check": ["Confirm handlebar fit before filming.", "开拍前确认车把适配。"]
      },
      "storyboard": {
        "scenes": [
          {
            "startSeconds": 0,
            "endSeconds": 4,
            "visual": ["The rider points at the handlebar.", "骑行者指向车把。"],
            "voiceover": "Siehst du, wo es sitzt?",
            "translation": "你能看出它装在哪儿吗？",
            "subtitle": "Wo sitzt es?",
            "subtitleTranslation": "它装在哪儿？",
            "visualPrompt": "9:16 at a bike rack, natural daylight, close-up of the handlebar",
            "purpose": ["Pose the opening question.", "提出开场问题。"]
          },
          {
            "startSeconds": 4,
            "endSeconds": 30,
            "visual": ["Remove the end cap, reveal the mounting position, and close on the bike.", "打开端盖展示安装位置，最后用整车画面收尾。"],
            "voiceover": "Hier sitzt der Findhoo 200. Sieh dir die Montage an.",
            "translation": "这就是 Findhoo 200 的安装位置。看看怎么安装。",
            "subtitle": "Montage ansehen",
            "subtitleTranslation": "查看安装方式",
            "visualPrompt": "9:16, close-up of the end cap followed by a static wide shot",
            "purpose": ["Show how it is mounted and close with the CTA.", "展示安装方式并以行动号召收尾。"]
          }
        ]
      },
      "compliance": {
        "checks": [
          {
            "check_id": "installation-fit",
            "rule_id": null,
            "status": "needs_verification",
            "field_path": "storyboard.scenes[1].visual",
            "shot_no": 2,
            "note": "Confirm the handlebar fit on the bike used on set.",
            "evidence_refs": []
          }
        ]
      }
    }
  ]
}
```

- `item_id` comes from the request. Script Lab assigns the candidate ID, batch, revisions, and report version.
- `title`, `rationale.*`, `visual`, and `purpose` are pairs of `[English, Chinese]`. `copy.*` uses `[target-language text, Chinese translation]`. `language` uses a tag such as `de`, `en`, or `fr`. The storyboard's voiceover and subtitle use that language. The translation fields use Chinese.
- Use the confirmed plan and item reference variables to write the script. Script Lab copies the combination from the confirmed plan into the candidate. The response does not need `used_elements`. Multiple compatible pain points can appear in one script.
- Storyboard times are whole seconds, begin at zero, and have no gaps. End at the selected `LEN` duration (for example, 30 seconds for `L30`). With no length selection, use 30 seconds. Send an empty string for silent voiceover or omitted subtitles.
- Include a single combined compliance report. Each `check_id` is unique within the script. `status` must be `passed`, `failed`, `needs_verification`, or `not_applicable`. Set `rule_id` to the rule ID from `params.rules.active_constraints` or `null`. Use one-based `shot_no` and `null` for a check outside the storyboard. Cite only evidence used.
- The server also checks prohibited terms from the job's rule snapshot. Repair any failing checks before returning a usable script.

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
