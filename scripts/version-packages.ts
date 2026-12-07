/**
 * Applies pending changesets (version bumps + changelogs), then syncs the other files that record
 * the version. The Release workflow runs this to build the "Version Packages" PR.
 *
 * Usage: bun run version-packages (needs GITHUB_TOKEN for @changesets/changelog-github)
 */

import { $ } from "bun";

await $`changeset version`;

const { version } = await Bun.file("apps/server/package.json").json();

const specPath = "docs/public/openapi.json";
const spec = await Bun.file(specPath).json();
spec.info.version = version;
await Bun.write(specPath, JSON.stringify(spec, null, 2));

// Kodi reads the add-on's version from addon.xml, not package.json (@sofa/kodi is in the fixed group)
const addonXmlPath = "apps/kodi/service.sofa/addon.xml";
const addonXml = await Bun.file(addonXmlPath).text();
const versionAttr = /(<addon\b[^>]*\bversion=")[^"]*(")/;
if (!versionAttr.test(addonXml)) throw new Error(`No version attribute in ${addonXmlPath}`);
await Bun.write(
  addonXmlPath,
  addonXml.replace(versionAttr, (_, before: string, after: string) => before + version + after),
);

// bun.lock records every workspace's version; sync it now rather than in someone's next PR
await $`bun install --lockfile-only`;
