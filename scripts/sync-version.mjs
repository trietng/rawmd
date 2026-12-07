#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const VERSION_PATH = path.join(rootDir, "VERSION");
const PKG_PATH = path.join(rootDir, "frontend", "package.json");
const WAILS_CONFIG_PATH = path.join(rootDir, "build", "config.yml");
const ANDROID_GRADLE_PATH = path.join(rootDir, "build", "android", "app", "build.gradle");

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function normalizeVersion(raw) {
  return raw.trim().replace(/^v/, "");
}

function assertValidVersion(version, sourceLabel) {
  if (!SEMVER_RE.test(version)) {
    throw new Error(
      `Invalid semver version "${version}" from ${sourceLabel}. Expected format like 0.1.0 or 1.2.3-rc.1.`
    );
  }
}

function readCanonicalVersion() {
  const version = normalizeVersion(readFileSync(VERSION_PATH, "utf8"));
  assertValidVersion(version, "VERSION");
  return version;
}

function readPackageVersion() {
  const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
  return String(pkg.version ?? "").trim();
}

function writePackageVersion(version) {
  const raw = readFileSync(PKG_PATH, "utf8");
  const updated = raw.replace(
    /("version"\s*:\s*")[^"]*(")/,
    `$1${version}$2`
  );
  if (updated === raw && readPackageVersion() !== version) {
    throw new Error("Could not locate \"version\" field in frontend/package.json");
  }
  if (updated !== raw) {
    writeFileSync(PKG_PATH, updated, "utf8");
  }
}

function readOrWriteWailsInfoVersion(nextVersion) {
  const raw = readFileSync(WAILS_CONFIG_PATH, "utf8");
  const lineEnding = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);

  let inInfo = false;
  let found = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^info:\s*(#.*)?$/.test(line)) {
      inInfo = true;
      continue;
    }
    if (inInfo && /^\S/.test(line) && !line.startsWith("#")) {
      inInfo = false;
    }
    if (inInfo) {
      const m = line.match(/^(\s+version:\s*["'])([^"']*)(["'].*)$/);
      if (m) {
        found = m[2];
        if (nextVersion !== undefined) {
          lines[i] = `${m[1]}${nextVersion}${m[3]}`;
        }
        break;
      }
    }
  }

  if (found === null) {
    throw new Error("Could not locate info.version in build/config.yml");
  }

  if (nextVersion !== undefined && nextVersion !== found) {
    writeFileSync(WAILS_CONFIG_PATH, lines.join(lineEnding), "utf8");
  }
  return found;
}

function readAndroidVersion() {
  const raw = readFileSync(ANDROID_GRADLE_PATH, "utf8");
  const m = raw.match(/^\s*versionName\s+["']([^"']*)["']/m);
  if (!m) {
    throw new Error("Could not locate versionName in build/android/app/build.gradle");
  }
  return m[1];
}

function writeAndroidVersion(version) {
  const raw = readFileSync(ANDROID_GRADLE_PATH, "utf8");
  const updated = raw.replace(
    /^(\s*versionName\s+["'])[^"']*(["'])/m,
    `$1${version}$2`
  );
  if (updated !== raw) {
    writeFileSync(ANDROID_GRADLE_PATH, updated, "utf8");
  }
}

function runCheck() {
  const canonical = readCanonicalVersion();
  const checks = [
    ["frontend/package.json", readPackageVersion()],
    ["build/config.yml (info.version)", readOrWriteWailsInfoVersion()],
    ["build/android/app/build.gradle (versionName)", readAndroidVersion()],
  ];

  const mismatches = checks.filter(([, value]) => value !== canonical);
  if (mismatches.length > 0) {
    console.error(`Version drift detected (VERSION is ${canonical}):`);
    for (const [label, value] of mismatches) {
      console.error(`  - ${label}: ${value}`);
    }
    console.error("Run `task version:sync` or `node scripts/sync-version.mjs --sync` to fix.");
    process.exit(1);
  }

  console.log(`All version files are in sync: ${canonical}`);
}

function runSync(targetVersion) {
  const version = targetVersion
    ? normalizeVersion(targetVersion)
    : readCanonicalVersion();
  assertValidVersion(version, targetVersion ? "argument" : "VERSION");

  writeFileSync(VERSION_PATH, `${version}\n`, "utf8");
  writePackageVersion(version);
  readOrWriteWailsInfoVersion(version);
  writeAndroidVersion(version);

  console.log(`Synced version ${version} across:`);
  console.log("  - VERSION");
  console.log("  - frontend/package.json");
  console.log("  - build/config.yml");
  console.log("  - build/android/app/build.gradle");
}

const arg = process.argv[2];
if (arg === "--check") {
  runCheck();
} else if (arg === "--sync" || !arg) {
  runSync(null);
} else if (arg === "-h" || arg === "--help") {
  console.log("Usage:");
  console.log("  node scripts/sync-version.mjs --check        Verify all version files match VERSION");
  console.log("  node scripts/sync-version.mjs --sync         Sync all manifest files from VERSION");
  console.log("  node scripts/sync-version.mjs <x.y.z>        Set VERSION and sync all manifest files");
} else {
  runSync(arg);
}
