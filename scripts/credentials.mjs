import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, lstat } from "node:fs/promises";
import { join } from "node:path";

// Only a random wrapping key goes to Keychain. Never put a secret on the command line.
// macOS's own tool stores and reads it, for the app too: Margin has no paid Apple signature,
// so with Electron's safeStorage macOS would ask for the Mac password after every update.
// The file alone is then useless, for example in a backup. A program that runs as this user
// and asks Keychain for this very key could still get it.
function security(args, input = "") {
  return new Promise((resolve, reject) => {
    const child = execFile("/usr/bin/security", args, { timeout: 60000 }, (error, stdout) => {
      if (error) reject(Error("Keychain unavailable"));
      else resolve(stdout.trim());
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

export const APP_KEY = "io.github.vandit2209.margin", LOCAL_KEY = `${APP_KEY}.local`;
export const keychainItem = service => ["-s", service, "-a", "ChatGPT"];

export function keychainProtection(service) {
  if (process.platform !== "darwin") return null;
  return async creating => {
    const args = ["find-generic-password", ...keychainItem(service)];
    if (creating) {
      try { await security(args); }
      catch {
        // Don't replace an existing key if another server created it first.
        const key = randomBytes(32).toString("hex");
        await security(["-i"], `add-generic-password -s ${service} -a ChatGPT -T /usr/bin/security -w ${key}\n`);
      }
    }
    const hex = await security([...args, "-w"]);
    if (!/^[a-f0-9]{64}$/.test(hex)) throw Error("Keychain unavailable");
    return keyProtection(Buffer.from(hex, "hex"));
  };
}

export function keyProtection(key) {
  return {
    encrypt(text) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      const bytes = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), bytes]);
    },
    decrypt(bytes) {
      const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
    },
  };
}

export function desktopProtection(storage, platform = process.platform) {
  return async () => {
    if (!await storage.isAsyncEncryptionAvailable()) return null;
    if (platform === "linux" && ["basic_text", "unknown"].includes(storage.getSelectedStorageBackend())) return null;
    return {
      encrypt: text => storage.encryptStringAsync(text),
      decrypt: async bytes => (await storage.decryptStringAsync(bytes)).result,
    };
  };
}

function unavailable() {
  return Object.assign(Error("Could not protect your ChatGPT sign-in. Check your credential store and folder permissions, then restart Margin."), { status: 503 });
}

/** A failed unlock must never overwrite the saved record with a new login. */
export function credentials(dataDir, protection) {
  const file = join(dataDir, "chatgpt.json");
  let vault, mode = "unopened";
  async function unlock(creating) {
    try { vault = await protection?.(creating); } catch { vault = null; }
    mode = vault ? "protected" : "session";
  }
  async function save(store) {
    if (mode === "unopened") await unlock(true);
    if (!vault) return;
    const temporary = file + "." + randomBytes(12).toString("hex") + ".tmp";
    try {
      const text = JSON.stringify(store);
      const encrypted = await vault.encrypt(text);
      if (await vault.decrypt(encrypted) !== text) throw unavailable();
      const data = JSON.stringify({ version: 1, encrypted: encrypted.toString("base64") });
      await mkdir(dataDir, { recursive: true, mode: 0o700 });
      const handle = await open(temporary, "wx", 0o600);
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally { await handle.close(); }
      await rename(temporary, file);
    } catch {
      await rm(temporary, { force: true }).catch(() => {});
      throw unavailable();
    }
  }
  async function read() {
    let info;
    try { info = await lstat(file); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw unavailable();
    }
    try {
      if (!info.isFile() || info.nlink !== 1) throw unavailable();
      const saved = JSON.parse(await readFile(file, "utf8"));
      const legacy = !Object.hasOwn(saved, "version") && !Object.hasOwn(saved, "encrypted");
      if (!legacy && (saved.version !== 1 || typeof saved.encrypted !== "string")) throw unavailable();
      await unlock(legacy);
      if (!vault) {
        mode = legacy ? "legacyLocked" : "locked";
        return null;
      }
      const record = legacy ? saved : JSON.parse(await vault.decrypt(Buffer.from(saved.encrypted, "base64")));
      if (typeof record.hostId !== "string" || !Array.isArray(record.accounts)) throw unavailable();
      for (const account of record.accounts) delete account.idToken;
      if (legacy) await save(record);
      return record;
    } catch {
      throw unavailable();
    }
  }
  return { read, save, get mode() { return mode; }, remove: () => rm(file, { force: true }) };
}
