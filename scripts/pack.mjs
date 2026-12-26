import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [pack, rawVersion, repository = "PVPGOOD/agent-platform-extensions", outDirArg = "release-assets"] =
  process.argv.slice(2);

const versionPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const repositoryPattern = /^[\w.-]+\/[\w.-]+$/;
const minPlatformVersion = "0.16.6";

if (!["skills", "mcp"].includes(pack)) {
  console.error("Usage: node scripts/pack.mjs <skills|mcp> <vX.Y.Z|pack-vX.Y.Z> [owner/repo] [outDir]");
  process.exit(1);
}

const version = rawVersion?.startsWith(`${pack}-`) ? rawVersion.slice(pack.length + 1) : rawVersion;
if (!version || !versionPattern.test(version)) {
  console.error(`Invalid version "${rawVersion}". Expected vX.Y.Z or ${pack}-vX.Y.Z.`);
  process.exit(1);
}
if (!repositoryPattern.test(repository)) {
  console.error(`Invalid repository "${repository}".`);
  process.exit(1);
}

const signingKey = process.env.EXTENSIONS_SIGNING_KEY;
delete process.env.EXTENSIONS_SIGNING_KEY;

// Run validation first
execFileSync(process.execPath, [path.join(root, "scripts", "validate.mjs"), pack], {
  cwd: root,
  stdio: "inherit",
});

const outDir = path.resolve(root, outDirArg);
fs.mkdirSync(outDir, { recursive: true });

const stageDir = fs.mkdtempSync(path.join(outDir, `.stage-${pack}-`));
try {
  const sourceDir = path.join(root, pack);
  const destDir = path.join(stageDir, pack);
  if (pack === "mcp") {
    fs.mkdirSync(destDir, { recursive: true });
    for (const item of ["catalog.json", "feeds-catalog.json", "knowledge-sources.json", "manifests", "plugins"]) {
      const srcItem = path.join(sourceDir, item);
      if (fs.existsSync(srcItem)) {
        fs.cpSync(srcItem, path.join(destDir, item), { recursive: true });
      }
    }
  } else {
    fs.cpSync(sourceDir, destDir, { recursive: true });
  }
  fs.writeFileSync(path.join(stageDir, "VERSION"), `${version}\n`, "utf8");
  fs.writeFileSync(path.join(stageDir, "PACK"), `${pack}\n`, "utf8");

  const file = `${pack}-${version}.tar.gz`;
  const archivePath = path.join(outDir, file);
  const entries = [pack, "VERSION", "PACK"];
  execFileSync("tar", ["-czf", archivePath, ...entries], {
    cwd: stageDir,
    stdio: "inherit",
    windowsHide: true,
  });

  const buffer = fs.readFileSync(archivePath);
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const size = buffer.byteLength;

  let commit = "0".repeat(40);
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // Allow packing before the first git commit.
  }

  const manifest = {
    pack,
    repository,
    version,
    schemaVersion: 1,
    minPlatformVersion,
    maxPlatformVersion: null,
    commit,
    builtAt: new Date().toISOString(),
    asset: { file, sha256, size },
  };

  let signed = manifest;
  if (signingKey) {
    const privateKey = createPrivateKey({
      key: Buffer.from(signingKey, "base64"),
      format: "der",
      type: "pkcs8",
    });
    if (privateKey.asymmetricKeyType !== "ed25519") {
      throw new Error("Expected Ed25519 signing key (PKCS#8 DER base64)");
    }
    const sig = sign(null, Buffer.from(JSON.stringify(manifest)), privateKey).toString("base64");
    signed = { ...manifest, signature: sig };
  }

  const manifestFile = `${pack}-latest.json`;
  fs.writeFileSync(path.join(outDir, manifestFile), `${JSON.stringify(signed, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(outDir, "SHA256SUMS"), `${sha256}  ${file}\n`, "utf8");
  console.log(`Packed ${file} (${size} bytes, sha256=${sha256.slice(0, 12)}…) -> ${outDir}`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
