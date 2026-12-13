export const personaUpload = {
  maxImages: 6,
  maxImageBytes: 8 * 1024 * 1024,
  maxTotalBytes: 24 * 1024 * 1024,
  maxNotesLength: 1500,
  types: ["image/jpeg", "image/png", "image/webp"] as readonly string[],
};

export type PersonaPrompt = {
  prompt_id: string;
  prompt_language: "en";
  critical_constraints: string[];
  negative_prompt: string[];
} & Record<string, unknown>;

export const personaStoryFields = ["backstory", "role", "mission", "motivation", "personality", "conflict", "voice"] as const;
export const personaShootFields = ["wardrobe", "setting", "lighting", "camera"] as const;
export type PersonaStoryField = typeof personaStoryFields[number];
export type PersonaShootField = typeof personaShootFields[number];
export type PersonaStory = Record<PersonaStoryField, string> & { name: string };
export type PersonaGeneration = { portrait: PersonaPrompt; character: PersonaStory; shoot: Record<PersonaShootField, string> };
export const personaSettingGroups = ["motivation", "production", "localization"] as const;
export type PersonaSettingGroup = typeof personaSettingGroups[number];
export type PersonaSettingRow = { id: string; label: string; value: string };
export type PersonaSettings = Record<PersonaSettingGroup, PersonaSettingRow[]> & {
  subtitle: string;
  introduction: string;
  localizationIntro: string;
};
export type StructuredPersona = Omit<PersonaGeneration, "character"> & {
  character: { name: string };
  settings: PersonaSettings;
};
export type PersonaProfile = PersonaGeneration | StructuredPersona;
export type PersonaRecord = { id: string; profile: PersonaProfile; revision?: string };
export const maxPersonaSettingRows = 24;

function isPersonaPrompt(value: unknown): value is PersonaPrompt {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prompt = value as Record<string, unknown>;
  const strings = (items: unknown) => Array.isArray(items) && items.length > 0 &&
    items.every(item => typeof item === "string" && item.trim());
  const group = (item: unknown) => item && typeof item === "object" && !Array.isArray(item) && Object.keys(item).length > 0;
  return typeof prompt.prompt_id === "string" && /^[a-z0-9_]+_v\d+$/i.test(prompt.prompt_id) &&
    prompt.prompt_language === "en" && strings(prompt.critical_constraints) && strings(prompt.negative_prompt) &&
    ["subject", "face", "hair", "outfit", "pose", "expression", "scene", "lighting", "camera", "output", "generation_params"]
      .every(field => group(prompt[field]));
}

function isPersonaBase(value: unknown): value is Pick<StructuredPersona, "portrait" | "character" | "shoot"> {
  if (!value || typeof value !== "object" || !("portrait" in value) || !("character" in value) || !("shoot" in value) ||
    !isPersonaPrompt(value.portrait) || !value.character || typeof value.character !== "object" ||
    !value.shoot || typeof value.shoot !== "object") return false;
  const character = value.character as Record<string, unknown>;
  const shoot = value.shoot as Record<string, unknown>;
  return typeof character.name === "string" && !!character.name.trim() && character.name.length <= 100 && personaShootFields.every(field => {
    const text = shoot[field];
    return typeof text === "string" && !!text.trim() && text.length <= 1600;
  });
}

export function isPersonaGeneration(value: unknown): value is PersonaGeneration {
  if (!isPersonaBase(value)) return false;
  const character = value.character as Record<string, unknown>;
  return personaStoryFields.every(field => {
    const text = character[field];
    return typeof text === "string" && !!text.trim() && text.length <= 1600;
  });
}

export function isStructuredPersona(value: unknown): value is StructuredPersona {
  if (!isPersonaBase(value) || !("settings" in value) || !value.settings || typeof value.settings !== "object") return false;
  const settings = value.settings as Record<string, unknown>;
  return ["subtitle", "introduction", "localizationIntro"].every(field =>
    typeof settings[field] === "string" && settings[field].length <= (field === "subtitle" ? 1600 : 2500)) &&
    personaSettingGroups.every(group => {
      const rows = settings[group];
      if (!Array.isArray(rows) || rows.length > maxPersonaSettingRows) return false;
      const ids = new Set<string>();
      return rows.every(row => {
        if (!row || typeof row.id !== "string" || !/^[a-z0-9_-]{1,50}$/i.test(row.id) || ids.has(row.id) ||
          typeof row.label !== "string" || !row.label.trim() || row.label.length > 100 ||
          typeof row.value !== "string" || !row.value.trim() || row.value.length > 1600) return false;
        ids.add(row.id);
        return true;
      });
    });
}

export function isPersonaProfile(value: unknown): value is PersonaProfile {
  return value && typeof value === "object" && "settings" in value ? isStructuredPersona(value) : isPersonaGeneration(value);
}

export function isGeneratedPersona(value: unknown): value is StructuredPersona {
  return isStructuredPersona(value) && !!value.settings.subtitle.trim() && !!value.settings.introduction.trim() &&
    !!value.settings.localizationIntro.trim() && personaSettingGroups.every(group => value.settings[group].length > 0);
}
