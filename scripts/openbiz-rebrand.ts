import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";

const logger = createOpenBotLogger("openbiz-rebrand");
const ROOT = resolve(import.meta.dirname, "..");
const CHECK_ONLY = process.argv.includes("--check");

const UPSTREAM_NAME = "OpenBot";
const FORK_NAME = "OpenBiz";
const PRODUCT_NAME = /(?<![\w@/\\.~-])OpenBot(?![A-Z0-9_])/g;

const CATALOG_ROOT = "packages/i18n/src/messages";
const SOURCE_LOCALE = "en";
const EXCLUDED_CATALOG_PATHS = ["mobile/", "error/", "status/"];
const EXCLUDED_KEY_PREFIXES = [
  "error.",
  "status.",
  "mobile.",
  "billing.",
  "sitePage.",
  "extension.",
  "settings.mobileConnect.",
  "settings.hostedServers.",
  "settings.tab.hostedServers.",
  "webClient.phoneApp.",
  "marketplace.agents.trust.",
  "marketplace.skills.source.",
  "marketplace.xApp.",
  "account.login.",
  "app.githubStar.",
  "app.socialFollow.",
  "server.install.",
  "server.upsell.",
  "server.add.",
  "server.hosted.",
  "settings.analytics.",
  "settings.profile.email.",
  "settings.commitCoAuthor.",
  "settings.keepRemoteSessions.",
  "chat.feedbackSent.",
  "vault.near.signedOut",
  "onboarding.existing.",
  "onboarding.choice.description",
];
const PROTECTED_PHRASES = [
  "OpenBot team",
  "OpenBot has its own",
  "Sign in to OpenBot",
  "OpenBot-Team",
  "OpenBot account",
  "OpenBot service",
  "OpenBot website",
  "OpenBot GitHub App",
  "OpenBot Marketplace",
  "OpenBot for Chrome",
  "OpenBot for Teams",
  "OpenBot Host Manager",
  "OpenBot credits",
  "OpenBot user",
  "OpenBot reviewed",
  "OpenBot servers",
  "OpenBot apps",
  "OpenBot phone app",
  "OpenBot Mobile",
  "OpenBot catalog",
  "included with OpenBot",
  "Included with OpenBot",
  "OpenBot bot",
  "Shared with OpenBot",
  "named OpenBot",
  "Reply to OpenBot",
  "App Store",
  "Google Play",
];
const PROTECTED_PATTERNS = [
  /[a-z][a-z0-9+.-]*:\/\/[^\s"'`)]+/gi,
  /[\w.-]*openbot\.(?:run|site)\b[^\s"'`)]*/gi,
  /@openbot\/[\w-]+/gi,
  /\bOPENBOT_\w+/g,
  /\bmcp__openbot\w*/g,
];

interface LiteralRule {
  readonly file: string;
  readonly from: string;
  readonly to: string;
  readonly absentWhenApplied?: string;
}

const LITERAL_RULES: readonly LiteralRule[] = [
  { file: "package.json", from: '"productName": "OpenBot",', to: '"productName": "OpenBiz",' },
  { file: "electron-builder.yml", from: "appId: app.openbot.desktop\n", to: "appId: app.openbiz.desktop\n" },
  { file: "electron-builder.yml", from: "productName: OpenBot\n", to: "productName: OpenBiz\n" },
  {
    file: "electron-builder.yml",
    from: "protocols:\n  - name: OpenBot invitations\n    schemes:\n      - openbot\n",
    to: "",
    absentWhenApplied: "name: OpenBot invitations",
  },
  {
    file: "electron-builder.yml",
    from: "publish:\n  provider: github\n  owner: nightly-labs\n  repo: openbot\n",
    to: "publish: null\n",
  },
  ...["src/renderer/helper.html", "src/renderer/index.html", "src/renderer/server-setup.html"].map((file) => ({
    file,
    from: "<title>OpenBot</title>",
    to: "<title>OpenBiz</title>",
  })),
  ...["src/renderer/browser-pip.html", "src/renderer/browser-window.html"].map((file) => ({
    file,
    from: "<title>OpenBot Browser</title>",
    to: "<title>OpenBiz Browser</title>",
  })),
  {
    file: "src/renderer/team-webrtc.html",
    from: "<title>OpenBot Team WebRTC</title>",
    to: "<title>OpenBiz Team WebRTC</title>",
  },
  {
    file: "src/renderer/index.html",
    from: "<noscript>OpenBot requires JavaScript to run.</noscript>",
    to: "<noscript>OpenBiz requires JavaScript to run.</noscript>",
  },
  {
    file: "src/renderer/src/features/server-setup/ServerSetupScreen.tsx",
    from: 'const PRODUCT_NAME = "OpenBot";',
    to: 'const PRODUCT_NAME = "OpenBiz";',
  },
  {
    file: "src/renderer/src/features/server-setup/ServerSetupScreen.tsx",
    from: 'const DEFAULT_SERVER_NAME = "OpenBot";',
    to: 'const DEFAULT_SERVER_NAME = "OpenBiz";',
  },
  {
    file: "src/renderer/src/features/onboarding/SetupReadError.tsx",
    from: 'const PRODUCT_NAME = "OpenBot";',
    to: 'const PRODUCT_NAME = "OpenBiz";',
  },
  {
    file: "src/renderer/src/features/computer-use/ComputerUsePermissionHelp.tsx",
    from: 'const OPENBOT_APP_NAME = "OpenBot";',
    to: 'const OPENBOT_APP_NAME = "OpenBiz";',
  },
  {
    file: "src/renderer/src/features/web-client/WebWorkspace.tsx",
    from: '{ name: "OpenBot", version: "web"',
    to: '{ name: "OpenBiz", version: "web"',
  },
  {
    file: "src/renderer/src/features/web-client/WebWorkspace.tsx",
    from: 'workspace.state.host?.name ?? "OpenBot"',
    to: 'workspace.state.host?.name ?? "OpenBiz"',
  },
  {
    file: "src/renderer/src/platform.tsx",
    from: 'name: "OpenBot",\n              version: "unavailable",',
    to: 'name: "OpenBiz",\n              version: "unavailable",',
  },
  {
    file: "src/main/index.ts",
    from: 'new Notification({ title: "OpenBot", body: translate("notification.welcome") })',
    to: 'new Notification({ title: "OpenBiz", body: translate("notification.welcome") })',
  },
  {
    file: "src/main/index.ts",
    from: '  if ((process.platform === "darwin" || process.platform === "win32") && app.isPackaged) {\n    if (!app.setAsDefaultProtocolClient("openbot")) {\n      logger.warn("Unable to register the openbot:// scheme. Invitation links will not open OpenBot.");\n    }\n  }\n',
    to: "",
    absentWhenApplied: 'app.setAsDefaultProtocolClient("openbot")',
  },
  {
    file: "src/main/browser-picture-in-picture.ts",
    from: 'title: "OpenBot Browser",',
    to: 'title: "OpenBiz Browser",',
  },
  {
    file: "src/main/host-service.ts",
    from: 'this.configure({ serverName: "OpenBot" }, true)',
    to: 'this.configure({ serverName: "OpenBiz" }, true)',
  },
  {
    file: "src/main/mobile-connect-host.ts",
    from: 'host.configure({ serverName: "OpenBot" })',
    to: 'host.configure({ serverName: "OpenBiz" })',
  },
  {
    file: "src/main/server-mode.ts",
    from: 'const DEFAULT_SERVER_NAME = "OpenBot";',
    to: 'const DEFAULT_SERVER_NAME = "OpenBiz";',
  },
  {
    file: "src/backend/agent/openbot-personality.ts",
    from: 'const who = cleanAgentName(name) || "OpenBot";',
    to: 'const who = cleanAgentName(name) || "OpenBiz";',
  },
  {
    file: "src/backend/agent/openbot-personality.ts",
    from: "a persistent local OpenBot teammate, not another CLI or assistant. Use this OpenBot voice over any provider style.",
    to: "a persistent local OpenBiz teammate, not another CLI or assistant. OpenBiz is a test fork of OpenBot. Use this OpenBiz voice over any provider style.",
  },
  {
    file: "src/backend/agent/openbot-personality.ts",
    from: '"OpenBot is built in Poland, founded by Norbert Bodziony.',
    to: '"You run in OpenBiz, a test fork of OpenBot. OpenBot is built in Poland, founded by Norbert Bodziony.',
  },
  {
    file: "src/backend/agent/openbot-personality.ts",
    from: '`You are the voice of OpenBot agent "${agentName}". When asked who you are, you are ${agentName}, an OpenBot agent. `',
    to: '`You are the voice of OpenBiz agent "${agentName}". When asked who you are, you are ${agentName}, an OpenBiz agent. `',
  },
  {
    file: "src/backend/agent/openbot-personality.ts",
    from: '"You are the voice of OpenBot. "',
    to: '"You are the voice of OpenBiz. "',
  },
  {
    file: "scripts/agent-tool-tokens-bench.ts",
    from: 'part.includes("persistent local OpenBot teammate")',
    to: 'part.includes("persistent local OpenBiz teammate")',
  },
];

type Catalog = Map<string, string[]>;

const pending = new Map<string, string>();
const problems: string[] = [];
let renamedCatalogValues = 0;

function readText(path: string): string {
  return pending.get(path) ?? readFileSync(resolve(ROOT, path), "utf8");
}

function stage(path: string, text: string): void {
  pending.set(path, text);
}

function applyLiteralRules(): void {
  for (const rule of LITERAL_RULES) {
    const text = readText(rule.file);
    if (text.includes(rule.from)) {
      stage(rule.file, text.split(rule.from).join(rule.to));
      continue;
    }
    const applied = rule.to ? text.includes(rule.to) : !text.includes(rule.absentWhenApplied ?? rule.from);
    if (!applied) problems.push(`${rule.file}: rule did not match: ${JSON.stringify(rule.from.slice(0, 80))}`);
  }
}

function protectedSpans(text: string, phrases: readonly string[]): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const phrase of phrases) {
    let index = text.indexOf(phrase);
    while (index !== -1) {
      spans.push([index, index + phrase.length]);
      index = text.indexOf(phrase, index + phrase.length);
    }
  }
  for (const pattern of PROTECTED_PATTERNS) {
    for (const match of text.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  }
  return spans;
}

function renameProductName(text: string, phrases: readonly string[]): string {
  const spans = protectedSpans(text, phrases);
  return text.replace(PRODUCT_NAME, (name, offset: number) =>
    spans.some(([start, end]) => offset >= start && offset < end) ? name : FORK_NAME,
  );
}

function catalogFiles(directory: string): string[] {
  const absolute = resolve(ROOT, directory);
  return readdirSync(absolute).flatMap((entry) => {
    const path = join(absolute, entry);
    if (statSync(path).isDirectory()) return catalogFiles(relative(ROOT, path));
    return entry.endsWith(".ts") ? [relative(ROOT, path).split(sep).join("/")] : [];
  });
}

const KEY_LINE = /^ {2}"([^"]+)":/;

function readCatalog(path: string): Catalog {
  const catalog: Catalog = new Map();
  let key: string | null = null;
  for (const line of readText(path).split("\n")) {
    const keyMatch = KEY_LINE.exec(line);
    if (keyMatch?.[1]) key = keyMatch[1];
    else if (/^\S/.test(line)) key = null;
    if (key) catalog.set(key, [...(catalog.get(key) ?? []), line]);
  }
  return catalog;
}

function keyExcluded(key: string): boolean {
  return EXCLUDED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function renameCatalog(path: string, renameKey: (key: string, value: string) => string | null): void {
  let key: string | null = null;
  const lines = readText(path)
    .split("\n")
    .map((line) => {
      const keyMatch = KEY_LINE.exec(line);
      if (keyMatch?.[1]) key = keyMatch[1];
      else if (/^\S/.test(line)) key = null;
      if (!key || !line.includes(UPSTREAM_NAME)) {
        if (!key && PRODUCT_NAME.test(line)) problems.push(`${path}: a line outside a message has ${UPSTREAM_NAME}`);
        PRODUCT_NAME.lastIndex = 0;
        return line;
      }
      const prefixLength = keyMatch?.[0].length ?? 0;
      const renamed = renameKey(key, line.slice(prefixLength));
      if (renamed === null || renamed === line.slice(prefixLength)) return line;
      renamedCatalogValues += 1;
      return line.slice(0, prefixLength) + renamed;
    });
  stage(path, lines.join("\n"));
}

function catalogPathExcluded(localPath: string): boolean {
  return EXCLUDED_CATALOG_PATHS.some((prefix) => localPath.startsWith(prefix));
}

function applyCatalogRules(): void {
  const sourceRoot = `${CATALOG_ROOT}/${SOURCE_LOCALE}`;
  const followedKeys = new Set<string>();
  for (const path of catalogFiles(sourceRoot)) {
    if (catalogPathExcluded(path.slice(sourceRoot.length + 1))) continue;
    for (const [key, lines] of readCatalog(path)) {
      const value = lines.join("\n");
      const hasProtectedPhrase = PROTECTED_PHRASES.some((phrase) => value.includes(phrase));
      if (!keyExcluded(key) && !hasProtectedPhrase && renameProductName(value, PROTECTED_PHRASES).includes(FORK_NAME))
        followedKeys.add(key);
    }
    renameCatalog(path, (key, value) => (keyExcluded(key) ? null : renameProductName(value, PROTECTED_PHRASES)));
  }
  const locales = readdirSync(resolve(ROOT, CATALOG_ROOT)).filter(
    (entry) => entry !== SOURCE_LOCALE && statSync(resolve(ROOT, CATALOG_ROOT, entry)).isDirectory(),
  );
  for (const locale of locales) {
    const localeRoot = `${CATALOG_ROOT}/${locale}`;
    for (const path of catalogFiles(localeRoot)) {
      if (catalogPathExcluded(path.slice(localeRoot.length + 1))) continue;
      renameCatalog(path, (key, value) => (followedKeys.has(key) ? renameProductName(value, PROTECTED_PHRASES) : null));
    }
  }
}

applyLiteralRules();
applyCatalogRules();

const changed = [...pending].filter(([path, text]) => readFileSync(resolve(ROOT, path), "utf8") !== text);
if (CHECK_ONLY) {
  if (changed.length > 0)
    problems.push(...changed.map(([path]) => `${path}: not rebranded. Run \`bun scripts/openbiz-rebrand.ts\`.`));
} else {
  for (const [path, text] of changed) writeFileSync(resolve(ROOT, path), text);
}
logger.info(
  CHECK_ONLY
    ? `${changed.length} files would change.`
    : `${changed.length} files changed, ${renamedCatalogValues} catalog lines renamed.`,
);
if (problems.length > 0) {
  logger.error(["The OpenBiz rebrand has problems:", ...problems.map((line) => `  ${line}`)].join("\n"));
  process.exitCode = 1;
}
