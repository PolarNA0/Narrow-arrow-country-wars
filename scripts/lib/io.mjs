import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const CONFIG_DIR = path.join(ROOT, "config");
export const LOCKS_DIR = path.join(CONFIG_DIR, "locks");
export const DATA_DIR = path.join(ROOT, "data");
export const LEVELS_DIR = path.join(DATA_DIR, "levels");

export const API = "https://api.narrowarrow.xyz";

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" && fallback !== undefined) return fallback;
    throw error;
  }
}

export async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

export async function loadEvent() {
  return readJson(path.join(CONFIG_DIR, "event.json"));
}

export async function loadMaps() {
  const maps = await readJson(path.join(CONFIG_DIR, "maps.json"), []);
  return maps.map((map) => ({
    type: "standard",
    ...map,
    closesAt: map.closesAt ?? map.releasedAt,
  }));
}

export async function loadLocks() {
  const files = await readdir(LOCKS_DIR).catch(() => []);
  const locks = {};
  for (const file of files.filter((name) => name.endsWith(".json"))) {
    const lock = await readJson(path.join(LOCKS_DIR, file));
    if (lock?.mapId) locks[lock.mapId] = lock;
  }
  return locks;
}

export function statusOf(map, now = Date.now()) {
  if (Date.parse(map.closesAt) <= now) return "closed";
  if (Date.parse(map.releasedAt) > now) return "scheduled";
  return "open";
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function apiGet(pathname, { attempts = 3 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(`${API}${pathname}`, {
        headers: { accept: "application/json" },
      });
      if (!response.ok) throw new Error(`${pathname} -> HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(400 * attempt);
    }
  }
  throw lastError;
}

export function geometryOf(level) {
  const info = level?.levelInfo ?? level ?? {};
  const obstacles = info?.data?.obstacles ?? [];
  const xs = [];
  const ys = [];
  for (const obstacle of obstacles) {
    for (const point of obstacle.points ?? []) {
      xs.push(point.x);
      ys.push(point.y);
    }
  }
  const bounds =
    xs.length === 0
      ? { minX: -100, minY: -100, maxX: 100, maxY: 100 }
      : { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  return {
    bounds,
    obstacles: obstacles.map((obstacle) => ({
      type: obstacle.obstacle_type,
      wallType: obstacle.wall_type ?? null,
      zoneType: obstacle.zone_type ?? null,
      thickness: obstacle.wall_thickness ?? null,
      points: (obstacle.points ?? []).map((point) => [point.x, point.y]),
      side: obstacle.side ?? null,
      portalId: obstacle.portal_id ?? null,
      order: obstacle.draw_order ?? 0,
    })),
  };
}
