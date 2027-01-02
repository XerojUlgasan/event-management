#!/usr/bin/env node
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readFile, readdir, readlink, stat, symlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const folders = [".agents", ".agent", ".claude", ".cursor"];

const tools = folders.slice(1);

let added = 0;
let conflicts = 0;

function conflict(path) {
  console.error(`Conflict: ${path}; left unchanged.`);
  conflicts++;
}

async function inspect(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;

    throw error;
  }
}

const source = join(root, ".agents", "skills");

const skills = (await readdir(source, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

for (const folder of tools) {
  const directory = join(root, folder, "skills");
  await mkdir(directory, { recursive: true });

  for (const name of await readdir(directory)) {
    if (!skills.includes(name)) conflict(`${folder}/skills/${name} has no source skill`);
  }

  for (const name of skills) {
    const path = join(directory, name);
    const target = `../../.agents/skills/${name}`;
    const entry = await inspect(path);

    if (!entry) {
      await symlink(target, path, "dir");
      added++;
    } else if (!entry.isSymbolicLink() || await readlink(path) !== target ||
      !(await stat(path).catch(() => null))?.isDirectory()) {
      conflict(`${folder}/skills/${name}`);
    }
  }
}

for (const name of ["mcp.json", "settings.json"]) {
  const copies = [];

  for (const folder of folders) {
    const path = join(root, folder, name);
    const entry = await inspect(path);

    if (entry) copies.push({ folder, path, entry });
  }

  if (!copies.length) continue;

  const first = copies[0];

  if (!first.entry.isFile() || (await Promise.all(copies.map(async (copy) =>
    copy.entry.isFile() && (await readFile(copy.path)).equals(await readFile(first.path)),
  ))).some((same) => !same)) {
    conflict(name);
    continue;
  }

  for (const folder of folders) {
    if (copies.some((copy) => copy.folder === folder)) continue;

    await mkdir(join(root, folder), { recursive: true });
    await copyFile(first.path, join(root, folder, name), constants.COPYFILE_EXCL);
    added++;
  }
}

console.log(`Agent sync: added ${added} entries; ${conflicts} conflicts.`);

if (conflicts) process.exitCode = 1;
