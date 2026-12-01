import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type {
  CloudAccount,
  CloudAccountConnectResult,
  CloudAccountStatus,
} from "@zennotes/bridge-contract/cloud-sync";
import type { CloudAuthDeepLinkRequest } from "./cloud-auth-request";
import {
  CLOUD_SIGN_IN_EXPIRED_MESSAGE,
  CLOUD_SIGN_IN_REFUSED_MESSAGE,
  CLOUD_SIGN_IN_UNEXPECTED_MESSAGE,
  cloudSignInExchangeError,
  encodeCloudErrorMessage,
} from "@zennotes/shared-domain/cloud-error-copy";
import { CloudServiceRequestError } from "./cloud-sync-client";

const PENDING_AUTH_FILE = "cloud-auth-pending.json";
const CLOUD_ACCOUNT_FILE = "cloud-account.json";
const AUTH_LIFETIME_MS = 5 * 60 * 1000;
const REVOKE_TIMEOUT_MS = 5_000;
const PRODUCTION_CLOUD_BASE_URL = "https://zennotes.org";
const DEVELOPMENT_CLOUD_BASE_URL = PRODUCTION_CLOUD_BASE_URL;
/** The Laravel Cloud origin 2.28.0 shipped with. The deployment moved to
 *  zennotes.org on release day and the old hostname stopped resolving, so a
 *  stored account pointing at it is migrated on first read: same service,
 *  same database, the token stays valid under the new origin. */
const LEGACY_CLOUD_BASE_URL = "https://zennotes.laravel.cloud";

interface PendingCloudAuth {
  base_url: string;
  state: string;
  code_verifier: string;
  expires_at: string;
}

interface CloudAuthExchangeResponse {
  token: string;
  user: CloudAccount["user"];
  device: CloudAccount["device"];
}

export interface CloudAuthManagerDependencies {
  storageDirectory: string;
  appVersion: string;
  deviceName: string;
  /** What this host tells the service it is. The desktop app, unless said. */
  platform?: "desktop" | "cli";
  fetchImplementation?: typeof fetch;
  openExternal(url: string): Promise<unknown>;
  getSecret(baseUrl: string): Promise<string | null>;
  setSecret(baseUrl: string, token: string): Promise<boolean>;
  deleteSecret(baseUrl: string): Promise<void>;
  now?: () => Date;
  randomState?: () => string;
  randomVerifier?: () => string;
  allowInsecureLocalDevelopment?: boolean;
  revokeTimeoutMs?: number;
}

export class CloudAuthManager {
  private readonly fetchImplementation: typeof fetch;
  private readonly now: () => Date;
  private readonly randomState: () => string;
  private readonly randomVerifier: () => string;

  constructor(private readonly dependencies: CloudAuthManagerDependencies) {
    this.fetchImplementation = dependencies.fetchImplementation ?? fetch;
    this.now = dependencies.now ?? (() => new Date());
    this.randomState =
      dependencies.randomState ?? (() => randomBytes(32).toString("base64url"));
    this.randomVerifier =
      dependencies.randomVerifier ??
      (() => randomBytes(32).toString("base64url"));
  }

  async status(): Promise<CloudAccountStatus> {
    const storedAccount = await this.readJson<unknown>(CLOUD_ACCOUNT_FILE);
    let account = isCloudAccount(storedAccount) ? storedAccount : null;
    if (account?.base_url === LEGACY_CLOUD_BASE_URL) {
      account = await this.migrateLegacyAccount(account);
    }
    if (account && (await this.dependencies.getSecret(account.base_url))) {
      return { state: "connected", account };
    }

    const pending = await this.readPending();
    if (pending) return { state: "connecting", account: null };
    return { state: "disconnected", account: null };
  }

  async connect(
    baseUrl: string,
    callbackUrl?: string,
  ): Promise<CloudAccountConnectResult> {
    const normalizedBaseUrl = normalizeCloudBaseUrl(
      baseUrl,
      this.dependencies.allowInsecureLocalDevelopment ?? false,
    );
    const expiresAt = new Date(this.now().getTime() + AUTH_LIFETIME_MS);
    const state = this.randomState();
    const codeVerifier = this.randomVerifier();
    if (!isBoundedState(state) || !isCodeVerifier(codeVerifier)) {
      throw new Error(
        "ZenNotes could not create a secure cloud sign-in request.",
      );
    }
    const pending: PendingCloudAuth = {
      base_url: normalizedBaseUrl,
      state,
      code_verifier: codeVerifier,
      expires_at: expiresAt.toISOString(),
    };
    await this.writeJson(PENDING_AUTH_FILE, pending);

    const authorizationUrl = new URL("/app/connect", `${normalizedBaseUrl}/`);
    authorizationUrl.searchParams.set("state", pending.state);
    authorizationUrl.searchParams.set(
      "code_challenge",
      createCodeChallenge(codeVerifier),
    );
    authorizationUrl.searchParams.set("code_challenge_method", "S256");
    // A host that is not the app says so before anyone approves, so the page
    // can describe what is being approved. The app sends nothing, as before.
    const platform = this.dependencies.platform ?? "desktop";
    if (platform !== "desktop") {
      authorizationUrl.searchParams.set("platform", platform);
    }
    if (callbackUrl) {
      if (!isLoopbackCallbackUrl(callbackUrl)) {
        await this.removeFile(PENDING_AUTH_FILE);
        throw new Error("ZenNotes created an invalid local sign-in callback.");
      }
      authorizationUrl.searchParams.set("callback_url", callbackUrl);
    }
    try {
      await this.dependencies.openExternal(authorizationUrl.toString());
    } catch (error) {
      await this.removeFile(PENDING_AUTH_FILE);
      throw error;
    }

    return {
      authorization_url: authorizationUrl.toString(),
      expires_at: pending.expires_at,
    };
  }

  async complete(
    request: CloudAuthDeepLinkRequest,
  ): Promise<CloudAccountStatus> {
    const pending = await this.readPending();
    if (!pending || !safeEquals(request.state, pending.state)) {
      throw new Error(CLOUD_SIGN_IN_EXPIRED_MESSAGE);
    }
    try {
      return await this.exchange(pending, request);
    } catch (error) {
      // The code is spent and the browser says the sign-in failed, so this
      // request can no longer finish: stop showing "Finish signing in in
      // your browser" for the minutes it has left.
      await this.removeFile(PENDING_AUTH_FILE);
      throw error;
    }
  }

  private async exchange(
    pending: PendingCloudAuth,
    request: CloudAuthDeepLinkRequest,
  ): Promise<CloudAccountStatus> {
    let response: Response;
    try {
      response = await this.fetchImplementation(
        `${pending.base_url}/api/v1/app/exchange`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            code: request.code,
            state: request.state,
            code_verifier: pending.code_verifier,
            device_name: this.dependencies.deviceName,
            platform: this.dependencies.platform ?? "desktop",
            app_version: this.dependencies.appVersion,
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );
    } catch (error) {
      throw cloudSignInExchangeError(error);
    }
    const payload = await parseExchangeResponse(response);
    if (!response.ok) {
      const refusal = exchangeRefusal(payload);
      // Busy or broken service: "connect again", since sign-in never retries.
      if (response.status === 429 || response.status >= 500) {
        throw cloudSignInExchangeError(
          new CloudServiceRequestError(
            refusal.message ?? `ZenNotes Cloud sign-in failed (${response.status}).`,
            response.status,
            refusal.code,
          ),
        );
      }
      const refused = new Error(
        encodeCloudErrorMessage({
          message: CLOUD_SIGN_IN_REFUSED_MESSAGE,
          detail: `HTTP ${response.status} · ${refusal.message ?? "no message"}`,
          kind: "other",
        }),
      );
      // The sentence above is the app's, and it is what the app shows. A host
      // that words its own refusals (the command line) reads which one it was.
      if (refusal.code) Object.assign(refused, { code: refusal.code });
      throw refused;
    }
    return await this.keep(pending.base_url, payload);
  }

  /**
   * Finish a sign-in whose answer was obtained another way: a host that signs
   * in with a code typed on another device polls for the same answer the
   * exchange gives, and hands it here to be kept exactly as the exchange's is.
   */
  async adopt(
    baseUrl: string,
    payload: Record<string, unknown>,
  ): Promise<CloudAccountStatus> {
    return await this.keep(
      normalizeCloudBaseUrl(
        baseUrl,
        this.dependencies.allowInsecureLocalDevelopment ?? false,
      ),
      payload,
    );
  }

  private async keep(
    baseUrl: string,
    payload: Record<string, unknown>,
  ): Promise<CloudAccountStatus> {
    if (!isExchangeResponse(payload)) {
      throw new Error(CLOUD_SIGN_IN_UNEXPECTED_MESSAGE);
    }
    if (!(await this.dependencies.setSecret(baseUrl, payload.token))) {
      // On Linux this almost always means Chromium settled on its plaintext
      // key store because it did not recognize the desktop environment, so
      // point at the override instead of leaving a dead end.
      throw new Error(
        process.platform === "linux"
          ? "ZenNotes couldn't save your sign-in safely, so this device is not signed in. " +
            "ZenNotes keeps it in your system keyring, and none answered. Make sure a " +
            "keyring app such as GNOME Keyring is running. If it is, quit ZenNotes, start " +
            "it with the option --password-store=gnome-libsecret, and sign in again."
          : "ZenNotes couldn't save your sign-in safely in this computer's keychain, so " +
            "this device is not signed in. Quit and reopen ZenNotes, then choose Connect " +
            "ZenNotes Cloud again.",
      );
    }

    const account: CloudAccount = {
      base_url: baseUrl,
      user: payload.user,
      device: payload.device,
      connected_at: this.now().toISOString(),
    };
    await this.writeJson(CLOUD_ACCOUNT_FILE, account);
    await this.removeFile(PENDING_AUTH_FILE);

    return { state: "connected", account };
  }

  async logout(): Promise<CloudAccountStatus> {
    const storedAccount = await this.readJson<unknown>(CLOUD_ACCOUNT_FILE);
    const account = isCloudAccount(storedAccount) ? storedAccount : null;
    if (account) {
      await this.revokeDevice(account);
      await this.dependencies.deleteSecret(account.base_url);
    }
    await Promise.all([
      this.removeFile(CLOUD_ACCOUNT_FILE),
      this.removeFile(PENDING_AUTH_FILE),
    ]);
    return { state: "disconnected", account: null };
  }

  /** Ask the service to revoke this device and every token it holds, as
   *  Connected apps on the website does, while the token still exists to ask
   *  with. Signing out never depends on the answer: offline, after a
   *  failure, or once the service has kept it waiting a few seconds, it
   *  signs out anyway, and the device stays listed on the website until it
   *  is removed there. A legacy account asks the origin its token moved to. */
  private async revokeDevice(account: CloudAccount): Promise<void> {
    try {
      const token = await this.dependencies.getSecret(account.base_url);
      if (!token) return;
      const baseUrl = normalizeCloudBaseUrl(
        account.base_url === LEGACY_CLOUD_BASE_URL
          ? PRODUCTION_CLOUD_BASE_URL
          : account.base_url,
        this.dependencies.allowInsecureLocalDevelopment ?? false,
      );
      const response = await this.fetchImplementation(
        `${baseUrl}/api/v1/devices/current`,
        {
          method: "DELETE",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
          },
          redirect: "error",
          signal: AbortSignal.timeout(
            this.dependencies.revokeTimeoutMs ?? REVOKE_TIMEOUT_MS,
          ),
        },
      );
      // 401 means the token is already gone, which is what was asked for.
      if (!response.ok && response.status !== 401) {
        console.warn(
          `[cloud] sign-out could not revoke this device (HTTP ${response.status})`,
        );
      }
    } catch (error) {
      console.warn("[cloud] sign-out could not revoke this device", error);
    }
  }

  /** Move a legacy-origin account to the production origin: rewrite the
   *  stored base_url and re-key the credential. The token is deleted from the
   *  old key only after it is safely stored under the new one; if any step
   *  fails, the account is left exactly as it was. */
  private async migrateLegacyAccount(
    account: CloudAccount,
  ): Promise<CloudAccount> {
    const token = await this.dependencies.getSecret(account.base_url);
    if (!token) return account;
    if (!(await this.dependencies.setSecret(PRODUCTION_CLOUD_BASE_URL, token))) {
      return account;
    }
    const migrated: CloudAccount = {
      ...account,
      base_url: PRODUCTION_CLOUD_BASE_URL,
    };
    await this.writeJson(CLOUD_ACCOUNT_FILE, migrated);
    await this.dependencies.deleteSecret(account.base_url);
    return migrated;
  }

  private async readPending(): Promise<PendingCloudAuth | null> {
    const storedPending = await this.readJson<unknown>(PENDING_AUTH_FILE);
    if (!isPendingCloudAuth(storedPending)) return null;
    const pending = storedPending;
    if (new Date(pending.expires_at).getTime() > this.now().getTime())
      return pending;
    await this.removeFile(PENDING_AUTH_FILE);
    return null;
  }

  private async readJson<Value>(fileName: string): Promise<Value | null> {
    try {
      return JSON.parse(
        await fs.readFile(
          path.join(this.dependencies.storageDirectory, fileName),
          "utf8",
        ),
      ) as Value;
    } catch {
      return null;
    }
  }

  private async writeJson(fileName: string, value: unknown): Promise<void> {
    await fs.mkdir(this.dependencies.storageDirectory, { recursive: true });
    const target = path.join(this.dependencies.storageDirectory, fileName);
    const temporary = `${target}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(value, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      await fs.rename(temporary, target);
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
  }

  private async removeFile(fileName: string): Promise<void> {
    await fs.rm(path.join(this.dependencies.storageDirectory, fileName), {
      force: true,
    });
  }
}

export function resolveCloudBaseUrl(
  requestedBaseUrl: string | undefined,
  isPackaged: boolean,
  configuredDevelopmentBaseUrl?: string,
): string {
  if (isPackaged) return PRODUCTION_CLOUD_BASE_URL;

  return (
    requestedBaseUrl?.trim() ||
    configuredDevelopmentBaseUrl?.trim() ||
    DEVELOPMENT_CLOUD_BASE_URL
  );
}

export function normalizeCloudBaseUrl(
  baseUrl: string,
  allowInsecureLocalDevelopment = false,
): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new Error("Enter a valid ZenNotes Cloud URL.");
  }

  const isLocalDevelopmentHost =
    ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.hostname.endsWith(".test");
  if (
    parsed.protocol !== "https:" &&
    !(
      allowInsecureLocalDevelopment &&
      isLocalDevelopmentHost &&
      parsed.protocol === "http:"
    )
  ) {
    throw new Error("ZenNotes Cloud must use HTTPS.");
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !["", "/"].includes(parsed.pathname)
  ) {
    throw new Error(
      "Enter the ZenNotes Cloud origin without a path, query, or credentials.",
    );
  }

  return parsed.origin;
}

function safeEquals(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return (
    leftBytes.length === rightBytes.length &&
    timingSafeEqual(leftBytes, rightBytes)
  );
}

function createCodeChallenge(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
}

function isBoundedState(value: string): boolean {
  return (
    value.length > 0 && value.length <= 128 && /^[A-Za-z0-9._-]+$/.test(value)
  );
}

function isCodeVerifier(value: string): boolean {
  return (
    value.length >= 43 &&
    value.length <= 128 &&
    /^[A-Za-z0-9._~-]+$/.test(value)
  );
}

function isLoopbackCallbackUrl(value: string): boolean {
  const match =
    /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/auth\/callback$/.exec(value);
  if (!match) return false;

  const port = Number(match[1]);
  return Number.isInteger(port) && port <= 65_535;
}

/** The exchange answers in Laravel's flat `{message}` shape for a bad code
 *  and in the API's `{error: {code, message}}` shape for everything else. */
function exchangeRefusal(payload: Record<string, unknown>): {
  message: string | null;
  code: string | null;
} {
  const nested =
    payload.error && typeof payload.error === "object"
      ? (payload.error as Record<string, unknown>)
      : null;
  const message = nested?.message ?? payload.message;
  const code = nested?.code ?? payload.code;
  return {
    message: typeof message === "string" && message ? message : null,
    code: typeof code === "string" && code ? code : null,
  };
}

async function parseExchangeResponse(
  response: Response,
): Promise<Record<string, unknown>> {
  try {
    const payload = (await response.json()) as unknown;
    return payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function isExchangeResponse(
  payload: Record<string, unknown>,
): payload is Record<string, unknown> & CloudAuthExchangeResponse {
  const user = payload.user as Record<string, unknown> | undefined;
  const device = payload.device as Record<string, unknown> | undefined;
  return (
    typeof payload.token === "string" &&
    payload.token.length > 0 &&
    !!user &&
    typeof user.name === "string" &&
    typeof user.email === "string" &&
    !!device &&
    typeof device.id === "string" &&
    typeof device.name === "string" &&
    ["desktop", "ios", "android", "cli"].includes(String(device.platform))
  );
}

function isPendingCloudAuth(value: unknown): value is PendingCloudAuth {
  if (!value || typeof value !== "object") return false;
  const pending = value as Partial<PendingCloudAuth>;
  return (
    typeof pending.base_url === "string" &&
    typeof pending.state === "string" &&
    isBoundedState(pending.state) &&
    typeof pending.code_verifier === "string" &&
    isCodeVerifier(pending.code_verifier) &&
    typeof pending.expires_at === "string" &&
    Number.isFinite(new Date(pending.expires_at).getTime())
  );
}

function isCloudAccount(value: unknown): value is CloudAccount {
  if (!value || typeof value !== "object") return false;
  const account = value as Partial<CloudAccount>;
  return (
    typeof account.base_url === "string" &&
    typeof account.connected_at === "string" &&
    !!account.user &&
    typeof account.user.name === "string" &&
    typeof account.user.email === "string" &&
    !!account.device &&
    typeof account.device.id === "string" &&
    typeof account.device.name === "string" &&
    ["desktop", "ios", "android", "cli"].includes(account.device.platform)
  );
}
