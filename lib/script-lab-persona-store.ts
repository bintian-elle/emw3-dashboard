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
