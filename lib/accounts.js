// Trading accounts. Each account has its own CSV + settings (+ backups).
// The account called "main" keeps the original file locations, so nothing already saved ever moves.
// "root" is the signed-in user's storage folder ("journal" for the owner, "users/<id>" for everyone else).
export const MAIN = "main";
export const accountsPath = (root) => `${root}/accounts.json`;
export const DEFAULT_ACCOUNTS = [{ id: MAIN, name: "Main account" }];

export const validId = (id) => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
export const validRoot = (r) => r === "journal" || /^users\/[a-z0-9]{8,40}$/.test(r);
export const basePath = (root, id) => (id === MAIN ? root : `${root}/accounts/${id}`);
export const csvPath = (root, id) => `${basePath(root, id)}/trading-journal.csv`;
export const settingsPath = (root, id) => `${basePath(root, id)}/settings.json`;
export const backupDir = (root, id) => `${basePath(root, id)}/backups`;
export const shotPath = (root, id, file) => `${basePath(root, id)}/shots/${file}`;
export const validShot = (f) => typeof f === "string" && /^[a-z0-9]{8,40}\.(webp|jpg|png)$/.test(f);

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
