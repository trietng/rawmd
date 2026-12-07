import { Collapsible } from "@base-ui/react/collapsible";
import { Field } from "@base-ui/react/field";
import { Switch } from "@base-ui/react/switch";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  FolderOpen,
  PlugZap,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  sharedCredentialVault,
  type MountSecret,
  type WebDavCredentials,
  type WebSecretPersistence,
} from "@/core/security/credential-vault";
import { pickOfflineDirectory } from "@/core/vfs/offline/offline-provider";
import { getAvailableProviderKinds } from "@/core/vfs/registry";
import type { MountConfig, ProviderKind } from "@/core/vfs/types";
import { getRuntimeKind } from "@/platform/runtime";
import {
  AppModal,
  AppModalClose,
  AppModalDescription,
  modalClasses,
} from "@/ui/common/app-modal";
import styles from "./mount-modal.module.css";

export interface MountSubmission {
  config: MountConfig;
  secret?: MountSecret;
  webPersistence?: WebSecretPersistence;
  passphrase?: string;
}

interface MountModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultStorageDir?: string | null;
  onAddMount: (submission: MountSubmission) => Promise<void> | void;
}

const PROVIDER_LABELS: Record<ProviderKind, { title: string; subtitle: string }> = {
  indexeddb: {
    title: "IndexedDB",
    subtitle: "Browser storage",
  },
  offline: {
    title: "Local Folder",
    subtitle: "Offline OS disk",
  },
  s3: {
    title: "S3 Storage",
    subtitle: "R2, AWS, B2, MinIO",
  },
  webdav: {
    title: "WebDAV",
    subtitle: "Nextcloud, NAS, DAV",
  },
};

function getS3CorsSnippet(): string {
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://rawmd.pages.dev";
  return JSON.stringify(
    [
      {
        AllowedOrigins: [origin],
        AllowedMethods: ["GET", "PUT", "DELETE", "HEAD"],
        AllowedHeaders: ["*"],
        ExposeHeaders: ["ETag", "Content-Type", "Last-Modified"],
        MaxAgeSeconds: 3600,
      },
    ],
    null,
    2
  );
}

function getWebDavCorsSnippet(): string {
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://rawmd.pages.dev";
  return `# Example Nginx / Caddy WebDAV CORS headers:
add_header Access-Control-Allow-Origin "${origin}" always;
add_header Access-Control-Allow-Methods "GET, PUT, DELETE, PROPFIND, MKCOL, MOVE, OPTIONS" always;
add_header Access-Control-Allow-Headers "Authorization, Content-Type, Depth, Destination, If-Match, Overwrite" always;
add_header Access-Control-Expose-Headers "ETag, Content-Type, Last-Modified" always;`;
}

export function MountModal({
  open,
  onOpenChange,
  defaultStorageDir,
  onAddMount,
}: MountModalProps) {
  const runtime = getRuntimeKind();
  const availableKinds = getAvailableProviderKinds(runtime);
  const initialKind: ProviderKind =
    runtime === "desktop" ? "offline" : "indexeddb";

  const [kind, setKind] = useState<ProviderKind>(initialKind);
  const [label, setLabel] = useState(
    initialKind === "offline" ? "Local Manuscript" : "New Browser Workspace"
  );
  const [assetsDir, setAssetsDir] = useState("/assets");

  // Offline FS fields
  const [rootPath, setRootPath] = useState(defaultStorageDir ?? "");

  // S3 fields
  const [s3Endpoint, setS3Endpoint] = useState("https://<account>.r2.cloudflarestorage.com");
  const [s3Region, setS3Region] = useState("auto");
  const [s3Bucket, setS3Bucket] = useState("");
  const [s3Prefix, setS3Prefix] = useState("");
  const [s3ForcePathStyle, setS3ForcePathStyle] = useState(true);
  const [s3AccessKey, setS3AccessKey] = useState("");
  const [s3SecretKey, setS3SecretKey] = useState("");

  // WebDAV fields
  const [davUrl, setDavUrl] = useState("");
  const [davAuthType, setDavAuthType] = useState<WebDavCredentials["authType"]>("basic");
  const [davUsername, setDavUsername] = useState("");
  const [davPassword, setDavPassword] = useState("");
  const [davToken, setDavToken] = useState("");

  // Web credential persistence
  const [webPersistence, setWebPersistence] = useState<WebSecretPersistence>("session");
  const [vaultPassphrase, setVaultPassphrase] = useState("");
  const [vaultUnlocked, setVaultUnlocked] = useState(
    () => runtime === "desktop" || sharedCredentialVault.isUnlocked()
  );
  const [hasExistingVault, setHasExistingVault] = useState(false);

  useEffect(() => {
    if (!open || runtime !== "web") return;
    setVaultUnlocked(sharedCredentialVault.isUnlocked());
    let cancelled = false;
    void sharedCredentialVault.hasEncryptedSecrets().then((has) => {
      if (!cancelled) setHasExistingVault(has);
    });
    return () => {
      cancelled = true;
    };
  }, [open, runtime]);

  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const handleBrowseFolder = async () => {
    setError(null);
    try {
      const picked = await pickOfflineDirectory(
        "Select folder to mount in rawmd",
        rootPath.trim() || defaultStorageDir || ""
      );
      if (picked) {
        setRootPath(picked);
        const parts = picked.replaceAll("\\", "/").split("/").filter(Boolean);
        const folderName = parts[parts.length - 1];
        if (folderName) setLabel(folderName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open folder picker.");
    }
  };

  const buildSubmission = (): MountSubmission => {
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      throw new Error("Please enter a name for this mounted directory.");
    }
    const id = `mount-${kind}-${Date.now()}`;
    const cleanAssetsDir = assetsDir.trim() || "/assets";

    if (kind === "indexeddb") {
      const slug = trimmedLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      return {
        config: {
          id,
          kind: "indexeddb",
          label: trimmedLabel,
          dbName: `rawmd-vfs-${slug || "ws"}-${Date.now()}`,
          assetsDir: cleanAssetsDir,
        },
      };
    }

    if (kind === "offline") {
      if (!rootPath.trim()) {
        throw new Error("Please select or enter a local directory path.");
      }
      return {
        config: {
          id,
          kind: "offline",
          label: trimmedLabel,
          rootPath: rootPath.trim(),
          assetsDir: cleanAssetsDir,
        },
      };
    }

    if (kind === "s3") {
      if (!s3Endpoint.trim() || !s3Bucket.trim()) {
        throw new Error("S3 endpoint URL and bucket name are required.");
      }
      if (!s3AccessKey.trim() || !s3SecretKey.trim()) {
        throw new Error("S3 Access Key ID and Secret Access Key are required.");
      }
      if (
        runtime === "web" &&
        webPersistence === "encrypted" &&
        !vaultUnlocked &&
        !vaultPassphrase
      ) {
        throw new Error(
          hasExistingVault
            ? "Enter your existing browser vault passphrase to save credentials."
            : "Enter a passphrase to encrypt credentials in the browser vault."
        );
      }
      return {
        config: {
          id,
          kind: "s3",
          label: trimmedLabel,
          endpoint: s3Endpoint.trim(),
          region: s3Region.trim() || "auto",
          bucket: s3Bucket.trim(),
          prefix: s3Prefix.trim(),
          forcePathStyle: s3ForcePathStyle,
          assetsDir: cleanAssetsDir,
        },
        secret: {
          accessKeyId: s3AccessKey.trim(),
          secretAccessKey: s3SecretKey.trim(),
        },
        webPersistence,
        passphrase: vaultPassphrase || undefined,
      };
    }

    // WebDAV
    if (!davUrl.trim()) {
      throw new Error("WebDAV server base URL is required.");
    }
    if (
      runtime === "web" &&
      webPersistence === "encrypted" &&
      !vaultUnlocked &&
      !vaultPassphrase
    ) {
      throw new Error(
        hasExistingVault
          ? "Enter your existing browser vault passphrase to save credentials."
          : "Enter a passphrase to encrypt credentials in the browser vault."
      );
    }
    return {
      config: {
        id,
        kind: "webdav",
        label: trimmedLabel,
        baseUrl: davUrl.trim(),
        assetsDir: cleanAssetsDir,
      },
      secret: {
        authType: davAuthType,
        username:
          davAuthType === "basic" || davAuthType === "digest"
            ? davUsername.trim()
            : undefined,
        password:
          davAuthType === "basic" || davAuthType === "digest"
            ? davPassword
            : undefined,
        token: davAuthType === "bearer" ? davToken.trim() : undefined,
      },
      webPersistence,
      passphrase: vaultPassphrase || undefined,
    };
  };

  const handleTestConnection = async () => {
    setError(null);
    setTestResult(null);
    setBusy(true);
    try {
      const sub = buildSubmission();
      if (sub.config.kind === "s3" && sub.secret && "accessKeyId" in sub.secret) {
        const { S3Provider } = await import("@/core/vfs/s3/s3-provider");
        const provider = new S3Provider(sub.config, { credentials: sub.secret });
        const res = await provider.testConnection();
        setTestResult(res);
      } else if (
        sub.config.kind === "webdav" &&
        sub.secret &&
        "authType" in sub.secret
      ) {
        const { WebDavProvider } = await import("@/core/vfs/webdav/webdav-provider");
        const provider = new WebDavProvider(sub.config, { credentials: sub.secret });
        const res = await provider.testConnection();
        setTestResult(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection test failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTestResult(null);
    setBusy(true);
    try {
      const sub = buildSubmission();
      await onAddMount(sub);
      setVaultPassphrase("");
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to mount directory.");
    } finally {
      setBusy(false);
    }
  };

  const isRemote = kind === "s3" || kind === "webdav";
  const corsSnippet = kind === "s3" ? getS3CorsSnippet() : getWebDavCorsSnippet();

  return (
    <AppModal
      open={open}
      onOpenChange={onOpenChange}
      title="Mount Directory"
      size="md"
      onSubmit={handleSubmit}
      footer={
        <>
          {isRemote ? (
            <button
              type="button"
              className={modalClasses.secondaryButton}
              disabled={busy}
              onClick={() => void handleTestConnection()}
            >
              <PlugZap size={13} />
              <span>Test Connection</span>
            </button>
          ) : (
            <span />
          )}

          <div className={modalClasses.footerGroup}>
            <AppModalClose className={modalClasses.secondaryButton}>
              Cancel
            </AppModalClose>
            <button
              type="submit"
              className={modalClasses.primaryButton}
              disabled={busy}
            >
              {busy ? "Mounting…" : "Mount Directory"}
            </button>
          </div>
        </>
      }
    >
      <AppModalDescription className={modalClasses.description}>
        Connect storage available for the{" "}
        {runtime === "desktop"
          ? "Wails desktop (CORS-free)"
          : "strictly client-side web"}{" "}
        runtime.
      </AppModalDescription>

              <ToggleGroup
                className={styles.providerGrid}
                value={[kind]}
                onValueChange={(next) => {
                  const selected = next[0] as ProviderKind | undefined;
                  if (selected) {
                    setKind(selected);
                    setError(null);
                    setTestResult(null);
                  }
                }}
              >
                {availableKinds.map((providerKind) => {
                  const meta = PROVIDER_LABELS[providerKind];
                  return (
                    <Toggle
                      key={providerKind}
                      value={providerKind}
                      className={styles.providerCard}
                    >
                      <span className={styles.providerName}>{meta.title}</span>
                      <span className={styles.providerSub}>{meta.subtitle}</span>
                    </Toggle>
                  );
                })}
              </ToggleGroup>

              {/* Upfront Web CORS limitation notice for S3 & WebDAV */}
              {runtime === "web" && isRemote && (
                <div className={styles.corsWarning}>
                  <div className={styles.corsHeader}>
                    <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <strong>Browser CORS Limitation (Strictly Client-Side):</strong>{" "}
                      {kind === "webdav"
                        ? "Requests go directly from your browser with no backend proxy. Most hosted WebDAV providers (Fastmail, Koofr, managed Nextcloud) block browser CORS—for CORS-locked servers, use the rawmd Desktop app (Wails), which bypasses browser CORS completely."
                        : "Requests go directly from your browser with no backend proxy. Your S3/R2/B2/MinIO bucket must have a CORS policy allowing this origin and exposing the ETag header (or use the rawmd Desktop app)."}
                    </div>
                  </div>

                  <Collapsible.Root>
                    <Collapsible.Trigger className={styles.corsGuideTrigger}>
                      <ChevronDown size={13} />
                      <span>Show {kind === "s3" ? "S3 / R2 Bucket" : "Self-Hosted WebDAV"} CORS Snippet</span>
                    </Collapsible.Trigger>
                    <Collapsible.Panel>
                      <div className={styles.snippetBox}>
                        <pre className={styles.snippetCode}>{corsSnippet}</pre>
                        <button
                          type="button"
                          className={styles.copySnippetBtn}
                          onClick={() => {
                            void navigator.clipboard.writeText(corsSnippet);
                            setCopiedSnippet(true);
                            setTimeout(() => setCopiedSnippet(false), 1600);
                          }}
                        >
                          {copiedSnippet ? <Check size={11} /> : <Copy size={11} />}
                          <span>{copiedSnippet ? "Copied" : "Copy"}</span>
                        </button>
                      </div>
                    </Collapsible.Panel>
                  </Collapsible.Root>
                </div>
              )}

              <Field.Root className={styles.field}>
                <Field.Label className={styles.label}>Workspace Name</Field.Label>
                <Field.Control
                  className={styles.input}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Book 1 Drafts"
                />
              </Field.Root>

              {kind === "offline" && (
                <Field.Root className={styles.field}>
                  <Field.Label className={styles.label}>Local Directory Path</Field.Label>
                  <div className={styles.inputRow}>
                    <Field.Control
                      className={styles.input}
                      value={rootPath}
                      onChange={(e) => setRootPath(e.target.value)}
                      placeholder={defaultStorageDir || "~/.rawmd/storage"}
                    />
                    <button
                      type="button"
                      className={modalClasses.secondaryButton}
                      onClick={handleBrowseFolder}
                    >
                      <FolderOpen size={14} />
                      <span>Browse…</span>
                    </button>
                  </div>
                </Field.Root>
              )}

              {kind === "s3" && (
                <>
                  <Field.Root className={styles.field}>
                    <Field.Label className={styles.label}>S3 Endpoint URL</Field.Label>
                    <Field.Control
                      className={styles.input}
                      value={s3Endpoint}
                      onChange={(e) => setS3Endpoint(e.target.value)}
                      placeholder="https://<account>.r2.cloudflarestorage.com"
                    />
                  </Field.Root>

                  <div className={styles.twoCol}>
                    <Field.Root className={styles.field}>
                      <Field.Label className={styles.label}>Bucket</Field.Label>
                      <Field.Control
                        className={styles.input}
                        value={s3Bucket}
                        onChange={(e) => setS3Bucket(e.target.value)}
                        placeholder="my-novels"
                      />
                    </Field.Root>
                    <Field.Root className={styles.field}>
                      <Field.Label className={styles.label}>Region</Field.Label>
                      <Field.Control
                        className={styles.input}
                        value={s3Region}
                        onChange={(e) => setS3Region(e.target.value)}
                        placeholder="auto or us-east-1"
                      />
                    </Field.Root>
                  </div>

                  <Field.Root className={styles.field}>
                    <Field.Label className={styles.label}>Key Prefix (Optional)</Field.Label>
                    <Field.Control
                      className={styles.input}
                      value={s3Prefix}
                      onChange={(e) => setS3Prefix(e.target.value)}
                      placeholder="e.g. drafts/book-1"
                    />
                  </Field.Root>

                  <div className={styles.twoCol}>
                    <Field.Root className={styles.field}>
                      <Field.Label className={styles.label}>Access Key ID</Field.Label>
                      <Field.Control
                        className={styles.input}
                        value={s3AccessKey}
                        onChange={(e) => setS3AccessKey(e.target.value)}
                        autoComplete="off"
                      />
                    </Field.Root>
                    <Field.Root className={styles.field}>
                      <Field.Label className={styles.label}>Secret Access Key</Field.Label>
                      <Field.Control
                        type="password"
                        className={styles.input}
                        value={s3SecretKey}
                        onChange={(e) => setS3SecretKey(e.target.value)}
                        autoComplete="off"
                      />
                    </Field.Root>
                  </div>

                  <label className={styles.switchRow}>
                    <span>Force path-style URLs (recommended for R2 / MinIO)</span>
                    <Switch.Root
                      className={styles.switchRoot}
                      checked={s3ForcePathStyle}
                      onCheckedChange={setS3ForcePathStyle}
                    >
                      <Switch.Thumb className={styles.switchThumb} />
                    </Switch.Root>
                  </label>
                </>
              )}

              {kind === "webdav" && (
                <>
                  <Field.Root className={styles.field}>
                    <Field.Label className={styles.label}>WebDAV Base URL</Field.Label>
                    <Field.Control
                      className={styles.input}
                      value={davUrl}
                      onChange={(e) => setDavUrl(e.target.value)}
                      placeholder="https://cloud.example.com/remote.php/dav/files/user/Writing"
                    />
                  </Field.Root>

                  <div className={styles.field}>
                    <span className={styles.label}>Authentication</span>
                    <ToggleGroup
                      className={styles.pillGroup}
                      value={[davAuthType]}
                      onValueChange={(next) => {
                        const chosen = next[0] as WebDavCredentials["authType"] | undefined;
                        if (chosen) setDavAuthType(chosen);
                      }}
                    >
                      <Toggle value="basic" className={styles.pillOption}>Basic Auth</Toggle>
                      <Toggle value="digest" className={styles.pillOption}>Digest Auth</Toggle>
                      <Toggle value="bearer" className={styles.pillOption}>Bearer Token</Toggle>
                      <Toggle value="none" className={styles.pillOption}>None</Toggle>
                    </ToggleGroup>
                  </div>

                  {(davAuthType === "basic" || davAuthType === "digest") && (
                    <div className={styles.twoCol}>
                      <Field.Root className={styles.field}>
                        <Field.Label className={styles.label}>Username</Field.Label>
                        <Field.Control
                          className={styles.input}
                          value={davUsername}
                          onChange={(e) => setDavUsername(e.target.value)}
                          autoComplete="off"
                        />
                      </Field.Root>
                      <Field.Root className={styles.field}>
                        <Field.Label className={styles.label}>Password / App Password</Field.Label>
                        <Field.Control
                          type="password"
                          className={styles.input}
                          value={davPassword}
                          onChange={(e) => setDavPassword(e.target.value)}
                          autoComplete="off"
                        />
                      </Field.Root>
                    </div>
                  )}

                  {davAuthType === "bearer" && (
                    <Field.Root className={styles.field}>
                      <Field.Label className={styles.label}>Bearer Token</Field.Label>
                      <Field.Control
                        type="password"
                        className={styles.input}
                        value={davToken}
                        onChange={(e) => setDavToken(e.target.value)}
                        autoComplete="off"
                      />
                    </Field.Root>
                  )}
                </>
              )}

              {/* Credential Storage Options */}
              {isRemote && (
                <div className={styles.vaultSection}>
                  {runtime === "desktop" ? (
                    <p className={styles.hint} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <ShieldCheck size={14} style={{ flexShrink: 0, color: "var(--accent)" }} />
                      <span>
                        Credentials are stored locally in your OS Keychain (Windows Credential Manager / macOS Keychain / Linux Secret Service).
                      </span>
                    </p>
                  ) : (
                    <>
                      <span className={styles.label}>Browser Credential Storage</span>
                      <ToggleGroup
                        className={styles.pillGroupTwo}
                        value={[webPersistence]}
                        onValueChange={(next) => {
                          const chosen = next[0] as WebSecretPersistence | undefined;
                          if (chosen) setWebPersistence(chosen);
                        }}
                      >
                        <Toggle value="session" className={styles.pillOption}>
                          Session Only (RAM)
                        </Toggle>
                        <Toggle value="encrypted" className={styles.pillOption}>
                          Encrypted Vault (Argon2id + AES-GCM)
                        </Toggle>
                      </ToggleGroup>
                      {webPersistence === "encrypted" &&
                        (vaultUnlocked ? (
                          <p
                            className={styles.hint}
                            style={{ display: "flex", alignItems: "center", gap: 6 }}
                          >
                            <ShieldCheck
                              size={14}
                              style={{ flexShrink: 0, color: "var(--accent)" }}
                            />
                            <span>
                              Browser vault is already unlocked for this session — credentials
                              will be encrypted with your existing vault passphrase.
                            </span>
                          </p>
                        ) : (
                          <Field.Root className={styles.field}>
                            <Field.Label className={styles.label}>
                              {hasExistingVault
                                ? "Existing Vault Passphrase"
                                : "Vault Passphrase"}
                            </Field.Label>
                            <Field.Control
                              type="password"
                              className={styles.input}
                              value={vaultPassphrase}
                              onChange={(e) => setVaultPassphrase(e.target.value)}
                              placeholder={
                                hasExistingVault
                                  ? "Enter your existing browser vault passphrase"
                                  : "Create a passphrase to encrypt keys in IndexedDB"
                              }
                            />
                            <p className={styles.hint}>
                              {hasExistingVault
                                ? "Entering your existing passphrase also unlocks your other saved remote mounts for this session."
                                : "One shared passphrase protects all saved S3 and WebDAV mounts in this browser."}
                            </p>
                          </Field.Root>
                        ))}
                    </>
                  )}
                </div>
              )}

              <Field.Root className={styles.field}>
                <Field.Label className={styles.label}>Pasted / Dropped Image Folder</Field.Label>
                <Field.Control
                  className={styles.input}
                  value={assetsDir}
                  onChange={(e) => setAssetsDir(e.target.value)}
                  placeholder="/assets"
                />
              </Field.Root>

              {testResult && (
                <div
                  className={
                    testResult.ok
                      ? modalClasses.successBox
                      : modalClasses.errorBox
                  }
                >
                  {testResult.message}
                </div>
              )}
              {error && <div className={modalClasses.errorBox}>{error}</div>}
    </AppModal>
  );
}
