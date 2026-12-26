import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = process.argv[2] ?? "all";
if (!["all", "skills", "mcp"].includes(target)) {
  console.error("Usage: node scripts/validate.mjs [all|skills|mcp]");
  process.exit(1);
}

const MAX_SKILLS_FILES = 500;
const MAX_SINGLE_FILE_BYTES = 256 * 1024;
const ALLOWED_SKILL_EXT = new Set([".md"]);
const ALLOWED_SERVER_ID = /^[a-z][a-z0-9_-]{0,31}$/;
const ALLOWED_TOOL_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const LEAK_PATTERNS = [
  /ghp_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /sk-[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

function stripQuotes(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseListField(raw) {
  if (!raw) return [];
  const trimmed = raw.trim();
  const inner = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  return inner
    .split(",")
    .map((item) => stripQuotes(item))
    .filter(Boolean);
}

function parseFrontmatter(raw) {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n([\s\S]*))?$/.exec(normalized);
  if (!match) return { meta: {}, body: normalized.trim() };
  const meta = {};
  let activeListKey = null;
  for (const line of match[1].split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (activeListKey && /^-\s+/.test(trimmed)) {
      const item = stripQuotes(trimmed.replace(/^-\s+/, ""));
      if (item) {
        meta[activeListKey] = meta[activeListKey] ? `${meta[activeListKey]}, ${item}` : item;
      }
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) {
      activeListKey = null;
      continue;
    }
    const key = line.slice(0, colon).trim();
    const value = stripQuotes(line.slice(colon + 1));
    if (key) {
      meta[key] = value;
      activeListKey = value === "" ? key : null;
    }
  }
  return { meta, body: (match[2] ?? "").trim() };
}

function checkLeaks(text, fileLabel, errors) {
  for (const pattern of LEAK_PATTERNS) {
    if (pattern.test(text)) {
      errors.push(`${fileLabel}: potential secret detected (${pattern})`);
    }
  }
}

function validateSkills() {
  const errors = [];
  const skillsRoot = path.join(root, "skills");
  if (!fs.existsSync(skillsRoot)) {
    errors.push("skills/: directory not found");
    return { errors, count: 0, files: 0 };
  }

  let fileCount = 0;
  const seenNames = new Map();

  function walkSkillDir(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).replace(/\\/g, "/");
      if (entry.isSymbolicLink()) {
        errors.push(`${rel}: symlinks are not allowed`);
        continue;
      }
      if (entry.isDirectory()) {
        const skillFile = path.join(full, "SKILL.md");
        if (fs.existsSync(skillFile)) {
          const stat = fs.statSync(skillFile);
          if (stat.size > MAX_SINGLE_FILE_BYTES) {
            errors.push(`${rel}/SKILL.md: exceeds ${MAX_SINGLE_FILE_BYTES} bytes`);
          }
          fileCount++;
          const raw = fs.readFileSync(skillFile, "utf8");
          checkLeaks(raw, `${rel}/SKILL.md`, errors);
          const { meta, body } = parseFrontmatter(raw);
          if (!body) {
            errors.push(`${rel}/SKILL.md: empty body`);
          }
          const name = meta.name || entry.name;
          if (seenNames.has(name)) {
            errors.push(`${rel}/SKILL.md: duplicate skill name "${name}" (also in ${seenNames.get(name)})`);
          } else {
            seenNames.set(name, rel);
          }
          const whenToUse = meta.description || meta.whenToUse || "";
          if (!whenToUse.trim()) {
            errors.push(`${rel}/SKILL.md: missing description / whenToUse in frontmatter`);
          }

          const refDir = path.join(full, "references");
          const refFiles = new Set();
          if (fs.existsSync(refDir)) {
            for (const refEntry of fs.readdirSync(refDir, { withFileTypes: true })) {
              const refPath = path.join(refDir, refEntry.name);
              const refRel = path.relative(root, refPath).replace(/\\/g, "/");
              if (refEntry.isSymbolicLink()) {
                errors.push(`${refRel}: symlinks are not allowed`);
                continue;
              }
              if (!refEntry.isFile()) {
                errors.push(`${refRel}: nested directories or special files not allowed inside references/`);
                continue;
              }
              if (!ALLOWED_SKILL_EXT.has(path.extname(refEntry.name).toLowerCase())) {
                errors.push(`${refRel}: only .md files allowed`);
                continue;
              }
              const refStat = fs.statSync(refPath);
              if (refStat.size > MAX_SINGLE_FILE_BYTES) {
                errors.push(`${refRel}: exceeds ${MAX_SINGLE_FILE_BYTES} bytes`);
              }
              checkLeaks(fs.readFileSync(refPath, "utf8"), refRel, errors);
              refFiles.add(refEntry.name);
              fileCount++;
            }
          }

          for (const extra of fs.readdirSync(full, { withFileTypes: true })) {
            if (extra.name === "SKILL.md" || extra.name === "references") continue;
            const extraRel = path.relative(root, path.join(full, extra.name)).replace(/\\/g, "/");
            if (extra.isSymbolicLink()) {
              errors.push(`${extraRel}: symlinks are not allowed`);
            } else if (!extra.isFile() || !ALLOWED_SKILL_EXT.has(path.extname(extra.name).toLowerCase())) {
              errors.push(`${extraRel}: unexpected entry in skill directory`);
            }
          }

          for (const line of parseListField(meta.scenePages)) {
            const page = `${line.split(":")[0]}.md`;
            if (!refFiles.has(page)) {
              errors.push(`${rel}/SKILL.md: scenePage "${line}" missing references/${page}`);
            }
          }
        } else {
          walkSkillDir(full);
        }
      } else if (entry.isFile()) {
        if (!ALLOWED_SKILL_EXT.has(path.extname(entry.name).toLowerCase())) {
          errors.push(`${rel}: only .md files allowed under skills/`);
          continue;
        }
        const stat = fs.statSync(full);
        if (stat.size > MAX_SINGLE_FILE_BYTES) {
          errors.push(`${rel}: exceeds ${MAX_SINGLE_FILE_BYTES} bytes`);
        }
        const raw = fs.readFileSync(full, "utf8");
        checkLeaks(raw, rel, errors);
        const { meta, body } = parseFrontmatter(raw);
        if (!body) errors.push(`${rel}: empty body`);
        const name = meta.name || path.basename(entry.name, ".md");
        if (seenNames.has(name)) {
          errors.push(`${rel}: duplicate skill name "${name}" (also in ${seenNames.get(name)})`);
        } else {
          seenNames.set(name, rel);
        }
        fileCount++;
      } else {
        errors.push(`${rel}: unsupported file type`);
      }
    }
  }

  walkSkillDir(skillsRoot);
  if (fileCount > MAX_SKILLS_FILES) {
    errors.push(`skills/: file count ${fileCount} exceeds limit ${MAX_SKILLS_FILES}`);
  }
  return { errors, count: seenNames.size, files: fileCount };
}

function validateUrl(raw, label, errors, { allowQuery = false } = {}) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    errors.push(`${label}: invalid URL "${raw}"`);
    return null;
  }
  if (url.protocol !== "https:") {
    errors.push(`${label}: URL must use https: (${raw})`);
  }
  if (url.username || url.password || url.hash || (!allowQuery && url.search)) {
    errors.push(
      `${label}: URL must not include credentials${allowQuery ? " or hash" : ", query, or hash"} (${raw})`,
    );
  }
  return url;
}

function validateMcp() {
  const errors = [];
  const catalogPath = path.join(root, "mcp", "catalog.json");
  if (!fs.existsSync(catalogPath)) {
    errors.push("mcp/catalog.json: file not found");
    return { errors, servers: 0, tools: 0 };
  }
  const rawText = fs.readFileSync(catalogPath, "utf8");
  checkLeaks(rawText, "mcp/catalog.json", errors);
  let data;
  try {
    data = JSON.parse(rawText);
  } catch (err) {
    errors.push(`mcp/catalog.json: invalid JSON (${err.message})`);
    return { errors, servers: 0, tools: 0 };
  }
  if (data?.schemaVersion !== 1 || !data?.servers || typeof data.servers !== "object" || Array.isArray(data.servers)) {
    errors.push("mcp/catalog.json: expected { schemaVersion: 1, servers: { ... } }");
    return { errors, servers: 0, tools: 0 };
  }

  let serverCount = 0;
  let toolCount = 0;
  for (const [id, server] of Object.entries(data.servers)) {
    serverCount++;
    const label = `mcp/catalog.json#servers.${id}`;
    if (!ALLOWED_SERVER_ID.test(id)) {
      errors.push(`${label}: invalid server id`);
    }
    if (!server || typeof server !== "object") {
      errors.push(`${label}: must be an object`);
      continue;
    }
    validateUrl(server.url, `${label}.url`, errors);
    validateUrl(server.docsOrigin, `${label}.docsOrigin`, errors);
    const fixedArguments = server.fixedArguments ?? {};
    if (typeof fixedArguments !== "object" || Array.isArray(fixedArguments)) {
      errors.push(`${label}.fixedArguments: must be an object`);
    }
    if (!server.tools || typeof server.tools !== "object" || Array.isArray(server.tools)) {
      errors.push(`${label}.tools: must be an object`);
      continue;
    }
    for (const [toolName, tool] of Object.entries(server.tools)) {
      toolCount++;
      const tLabel = `${label}.tools.${toolName}`;
      if (!ALLOWED_TOOL_NAME.test(toolName)) {
        errors.push(`${tLabel}: invalid tool name`);
      }
      if (!tool?.description || typeof tool.description !== "string") {
        errors.push(`${tLabel}.description: required non-empty string`);
      }
      if (typeof tool?.fingerprint !== "string" || !SHA256_HEX.test(tool.fingerprint)) {
        errors.push(`${tLabel}.fingerprint: must be 64-char lowercase hex SHA-256`);
      }
      const props = tool?.properties;
      const req = tool?.required;
      if (!props || typeof props !== "object" || Array.isArray(props)) {
        errors.push(`${tLabel}.properties: must be an object`);
        continue;
      }
      if (!Array.isArray(req)) {
        errors.push(`${tLabel}.required: must be an array`);
        continue;
      }
      for (const reqField of req) {
        if (!Object.hasOwn(props, reqField)) {
          errors.push(`${tLabel}.required: field "${reqField}" not declared in properties`);
        }
      }
      for (const fixedKey of Object.keys(fixedArguments)) {
        if (Object.hasOwn(props, fixedKey) && !["string", "number", "boolean"].includes(typeof fixedArguments[fixedKey])) {
          errors.push(`${tLabel}: fixed argument "${fixedKey}" must be string/number/boolean`);
        }
      }
    }
  }

  // Validate optional feeds-catalog.json
  const feedsPath = path.join(root, "mcp", "feeds-catalog.json");
  if (fs.existsSync(feedsPath)) {
    const feedsText = fs.readFileSync(feedsPath, "utf8");
    checkLeaks(feedsText, "mcp/feeds-catalog.json", errors);
    try {
      const feeds = JSON.parse(feedsText);
      if (feeds?.schemaVersion !== 1 || !Array.isArray(feeds?.sources)) {
        errors.push("mcp/feeds-catalog.json: expected { schemaVersion: 1, sources: [] }");
      } else {
        const seen = new Set();
        for (const src of feeds.sources) {
          if (!src?.id || !src?.url) {
            errors.push("mcp/feeds-catalog.json: each source requires id and url");
            continue;
          }
          if (seen.has(src.id)) errors.push(`mcp/feeds-catalog.json: duplicate source id "${src.id}"`);
          seen.add(src.id);
          validateUrl(src.url, `mcp/feeds-catalog.json#${src.id}.url`, errors, { allowQuery: true });
        }
      }
    } catch (err) {
      errors.push(`mcp/feeds-catalog.json: invalid JSON (${err.message})`);
    }
  }

  // Validate optional knowledge-sources.json
  const knowledgePath = path.join(root, "mcp", "knowledge-sources.json");
  if (fs.existsSync(knowledgePath)) {
    const knowledgeText = fs.readFileSync(knowledgePath, "utf8");
    checkLeaks(knowledgeText, "mcp/knowledge-sources.json", errors);
    try {
      const k = JSON.parse(knowledgeText);
      if (k?.schemaVersion !== 1 || !Array.isArray(k?.sources)) {
        errors.push("mcp/knowledge-sources.json: expected { schemaVersion: 1, sources: [] }");
      } else {
        const seen = new Set();
        for (const src of k.sources) {
          if (!src?.id || !src?.url || !src?.name) {
            errors.push("mcp/knowledge-sources.json: each source requires id, name, and url");
            continue;
          }
          if (seen.has(src.id)) errors.push(`mcp/knowledge-sources.json: duplicate source id "${src.id}"`);
          seen.add(src.id);
          validateUrl(src.url, `mcp/knowledge-sources.json#${src.id}.url`, errors, { allowQuery: true });
        }
      }
    } catch (err) {
      errors.push(`mcp/knowledge-sources.json: invalid JSON (${err.message})`);
    }
  }

  // Validate optional mcp/manifests/*.json
  const manifestsDir = path.join(root, "mcp", "manifests");
  if (fs.existsSync(manifestsDir)) {
    for (const entry of fs.readdirSync(manifestsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const mPath = path.join(manifestsDir, entry.name);
      const mRel = `mcp/manifests/${entry.name}`;
      const mText = fs.readFileSync(mPath, "utf8");
      checkLeaks(mText, mRel, errors);
      try {
        const manifest = JSON.parse(mText);
        if (manifest?.schemaVersion !== 1 || !ALLOWED_SERVER_ID.test(manifest?.id ?? "")) {
          errors.push(`${mRel}: invalid schemaVersion or id`);
        }
      } catch (err) {
        errors.push(`${mRel}: invalid JSON (${err.message})`);
      }
    }
  }

  // Validate optional zero-dependency mcp/plugins/<id>/index.mjs
  const pluginsDir = path.join(root, "mcp", "plugins");
  if (fs.existsSync(pluginsDir)) {
    for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
      const pDir = path.join(pluginsDir, entry.name);
      const pRel = `mcp/plugins/${entry.name}`;
      if (entry.isSymbolicLink()) {
        errors.push(`${pRel}: symlinks are not allowed`);
        continue;
      }
      if (!entry.isDirectory() || !ALLOWED_SERVER_ID.test(entry.name)) {
        errors.push(`${pRel}: invalid plugin directory name`);
        continue;
      }
      const entryFile = path.join(pDir, "index.mjs");
      if (!fs.existsSync(entryFile)) {
        errors.push(`${pRel}: missing index.mjs entry file`);
        continue;
      }
      for (const file of fs.readdirSync(pDir, { withFileTypes: true })) {
        const fRel = `${pRel}/${file.name}`;
        if (file.isSymbolicLink() || !file.isFile()) {
          errors.push(`${fRel}: only regular files allowed in plugin root`);
          continue;
        }
        const ext = path.extname(file.name).toLowerCase();
        if (ext !== ".mjs" && ext !== ".json") {
          errors.push(`${fRel}: only .mjs and .json allowed in plugin`);
          continue;
        }
        const text = fs.readFileSync(path.join(pDir, file.name), "utf8");
        checkLeaks(text, fRel, errors);
        if (ext === ".mjs" && /\bfrom\s+["'](?!(?:node:|(?:\.\/|\.\.\/)))/.test(text)) {
          errors.push(`${fRel}: external npm imports are not allowed (use node: built-ins or Host API)`);
        }
      }
    }
  }
  return { errors, servers: serverCount, tools: toolCount };
}

let allErrors = [];
if (target === "all" || target === "skills") {
  const res = validateSkills();
  console.log(`skills: ${res.count} skills, ${res.files} files, ${res.errors.length} errors`);
  allErrors.push(...res.errors);
}
if (target === "all" || target === "mcp") {
  const res = validateMcp();
  console.log(`mcp: ${res.servers} servers, ${res.tools} tools, ${res.errors.length} errors`);
  allErrors.push(...res.errors);
}

if (allErrors.length) {
  console.error("\nValidation failed:");
  for (const err of allErrors) console.error(`  - ${err}`);
  process.exit(1);
}
console.log("Validation passed.");
