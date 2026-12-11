'use strict';

// 通用 JSON 集合存储：零依赖、原子写、内存索引
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const MAX_ROWS = Number(process.env.MAX_ROWS || 3000);
const caches = new Map();

function fileFor(name) { return path.join(DATA_DIR, `${name}.json`); }

function collection(name) {
  if (caches.has(name)) return caches.get(name);
  const file = fileFor(name);
  let rows = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(parsed)) rows = parsed;
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[store] read', name, err.message);
  }
  const api = {
    name,
    all() { return rows; },
    find(fn) { return rows.filter(fn); },
    one(fn) { return rows.find(fn) || null; },
    push(row) {
      rows.push(row);
      if (rows.length > MAX_ROWS) rows = rows.slice(-MAX_ROWS);
      this.save();
      return row;
    },
    update(fn, patch) {
      const row = rows.find(fn);
      if (!row) return null;
      Object.assign(row, typeof patch === 'function' ? patch(row) : patch);
      this.save();
      return row;
    },
    save() {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(rows, null, 2), 'utf8');
      fs.renameSync(tmp, file);
    },
    clear() { rows = []; this.save(); },
    count() { return rows.length; },
  };
  caches.set(name, api);
  return api;
}

function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = { collection, newId, DATA_DIR };
