import "server-only";

import { isPersonaProfile, type PersonaRecord, type StructuredPersona } from "./script-lab-persona";
import { queryScriptLabFor, type ScriptLabVisibility } from "./script-lab-store";

export async function loadPersonaExamples(visibility: ScriptLabVisibility = "internal"): Promise<PersonaRecord[]> {
  const rows = await queryScriptLabFor<{ id: string; profile: unknown; revision: string }>(visibility, `
    SELECT id, profile, md5(profile::text) AS revision
    FROM script_lab.persona_examples
    ORDER BY created_at DESC, id
  `);

  return rows.flatMap(({ id, profile, revision }) => isPersonaProfile(profile) ? [{ id, profile, revision }] : []);
}

export async function savePersonaExample(id: string, revision: string, profile: StructuredPersona, visibility: ScriptLabVisibility = "internal"): Promise<PersonaRecord | null> {
  const [row] = await queryScriptLabFor<{ id: string; profile: StructuredPersona; revision: string }>(visibility, `
    UPDATE script_lab.persona_examples SET profile = $3::jsonb
    WHERE id = $1 AND md5(profile::text) = $2
    RETURNING id, profile, md5(profile::text) AS revision
  `, [id, revision, JSON.stringify(profile)]);
  return row ?? null;
}

export async function loadScriptPersona(id: string, visibility: ScriptLabVisibility = "internal") {
  const [row] = await queryScriptLabFor<{ profile: unknown }>(visibility,
    "SELECT profile FROM script_lab.persona_examples WHERE id=$1", [id]);
  if (!row || !isPersonaProfile(row.profile)) return null;
  const { character, shoot } = row.profile;
  return { id, character, shoot, ...("settings" in row.profile ? { settings: row.profile.settings } : {}) };
}

export async function confirmPersona(id: string, profile: StructuredPersona, email: string, visibility: ScriptLabVisibility) {
  await queryScriptLabFor(visibility, `
    INSERT INTO script_lab.persona_examples (id, profile, confirmed_by)
    VALUES ($1, $2::jsonb, $3) ON CONFLICT (id) DO NOTHING RETURNING id
  `, [id, JSON.stringify(profile), email]);
  const [record] = await queryScriptLabFor<PersonaRecord & { notified: boolean }>(visibility, `
    SELECT id, profile, md5(profile::text) AS revision, notified_at IS NOT NULL AS notified
    FROM script_lab.persona_examples WHERE id = $1 AND confirmed_by = $2
  `, [id, email]);
  if (!record) return null;
  return { record: { id: record.id, profile: record.profile, revision: record.revision },
    notified: record.notified };
}

export async function claimPersonaNotification(id: string, email: string, visibility: ScriptLabVisibility) {
  const [claim] = await queryScriptLabFor<{ claimed: string }>(visibility, `
    UPDATE script_lab.persona_examples SET notification_claimed_at = NOW()
    WHERE id = $1 AND confirmed_by = $2 AND notified_at IS NULL
      AND (notification_claimed_at IS NULL OR notification_claimed_at < NOW() - INTERVAL '2 minutes')
    RETURNING notification_claimed_at::text AS claimed
  `, [id, email]);
  return claim?.claimed;
}

export async function finishPersonaNotification(id: string, claim: string, sent: boolean, visibility: ScriptLabVisibility) {
  await queryScriptLabFor(visibility, `
    UPDATE script_lab.persona_examples
    SET notification_claimed_at = NULL, notified_at = CASE WHEN $3::boolean THEN NOW() ELSE NULL END
    WHERE id = $1 AND notification_claimed_at = $2::timestamptz RETURNING id
  `, [id, claim, String(sent)]);
}
