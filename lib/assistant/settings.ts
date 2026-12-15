import { getText, replaceTextIfUnchanged, storeEnabled } from "@/lib/server/objectStore";
import { INITIAL, validParameters, type Parameters, type Settings } from "./methods";

const KEY = "assistant/settings.json";

async function current(): Promise<{ raw: string | null; settings: Settings }> {
  const raw = storeEnabled() ? await getText(KEY) : null;
  if (raw == null) return { raw, settings: INITIAL };
  const s = JSON.parse(raw);
  if (!validParameters(s?.values) || !Number.isSafeInteger(s.version) || s.version < 1 || !Number.isSafeInteger(s.updatedAt)) {
    throw new Error("Invalid assistant settings");
  }
  return { raw, settings: s };
}

export const loadSettings = async () => (await current()).settings;

export async function saveSettings(version: number, values: Parameters): Promise<Settings | null> {
  if (!storeEnabled() || !validParameters(values)) throw new Error("Cannot save settings");
  const { raw, settings } = await current();
  if (version !== settings.version) return null;
  const next = { version: version + 1, updatedAt: Date.now(), values };
  return await replaceTextIfUnchanged(KEY, raw, JSON.stringify(next)) ? next : null;
}
