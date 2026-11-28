"use strict";

const fs = require("node:fs");
const path = require("node:path");

function dateFolderName(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function ensureDatedFolder(rootDir, date = new Date()) {
  const folder = path.join(rootDir, dateFolderName(date));
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

module.exports = { dateFolderName, ensureDatedFolder };
