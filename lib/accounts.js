// Trading accounts. Each account has its own CSV + settings (+ backups).
// The account called "main" keeps the original file locations, so nothing already saved ever moves.
export const MAIN = "main";
export const ACCOUNTS_PATH = "journal/accounts.json";
export const DEFAULT_ACCOUNTS = [{ id: MAIN, name: "Main account" }];

export const validId = (id) => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
export const basePath = (id) => (id === MAIN ? "journal" : `journal/accounts/${id}`);
export const csvPath = (id) => `${basePath(id)}/trading-journal.csv`;
export const settingsPath = (id) => `${basePath(id)}/settings.json`;
export const backupDir = (id) => `${basePath(id)}/backups`;

export const cleanName = (n) => String(n ?? "").replace(/\s+/g, " ").trim().slice(0, 40);

export function makeId(name, existingIds) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "account";
  for (;;) {
    const id = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
    if (id !== MAIN && !existingIds.includes(id)) return id;
  }
}

export function parseAccounts(text) {
  try {
    const list = JSON.parse(text).accounts;
    const ok = Array.isArray(list)
      ? list.filter((a) => a && validId(a.id) && cleanName(a.name)).map((a) => ({ id: a.id, name: cleanName(a.name) }))
      : [];
    return ok.length ? ok : [...DEFAULT_ACCOUNTS];
  } catch {
    return [...DEFAULT_ACCOUNTS];
  }
}
