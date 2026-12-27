// Read CVAT 1.1 point annotations into a draft import plan. Parsing never edits the project.
"use strict";
const PointReader = (() => {
  function normalizedName(name) {
    const path = String(name ?? "").replaceAll("\\", "/").replace(/^(\.\/)+/, "");
    const base = path.split("/").pop();
    if (!base.trim() || base === "." || path.split("/").includes("..") || /[\x00-\x1f]/.test(path)) {
      throw new Error("Every image in the XML must have a valid filename.");
    }
    return path;
  }

  function indexName(index, key, image) {
    // Preserve ambiguity so a duplicate name cannot silently select the last image.
    index.set(key, index.has(key) ? null : image);
  }

  function checkSize(element, image) {
    for (const axis of ["width", "height"]) {
      if (!element.hasAttribute(axis)) continue;
      const dimension = element.getAttribute(axis).trim();
      if (!/^\d+$/.test(dimension) || Number(dimension) !== image[axis]) {
        throw new Error(`${image.name} has a different ${axis} in the XML. Use the original ${image.width} × ${image.height} image.`);
      }
    }
  }

  function readGroups(element, image) {
    const groups = new Map();
    for (const shape of element.children) {
      if (shape.tagName !== "points") {
        throw new Error(`${image.name} contains <${shape.tagName}>. Import a CVAT points XML file.`);
      }
      const label = (shape.getAttribute("label") ?? "object").trim();
      if (!label) throw new Error(`A point in ${image.name} has an empty object label.`);
      const groupId = shape.getAttribute("group_id") ?? "0";
      if (!/^\d+$/.test(groupId) || !Number.isSafeInteger(Number(groupId))) {
        throw new Error(`Invalid group ID for ${image.name}.`);
      }
      // CVAT group 0 means ungrouped. Each of those shapes defines its own object.
      const key = Number(groupId) || shape;
      if (!groups.has(key)) groups.set(key, {label, points: []});
      const group = groups.get(key);
      if (group.label !== label) {
        throw new Error(`Group ${groupId} in ${image.name} has conflicting object labels.`);
      }
      const attributes = Array.from(shape.children).filter(
        child => child.tagName === "attribute" && child.getAttribute("name") === "prompt"
      );
      const prompt = attributes[0]?.textContent.trim().toLowerCase() ?? "include";
      if (attributes.length > 1 || !["include", "exclude"].includes(prompt)) {
        throw new Error(`Use include or exclude for each prompt in ${image.name}.`);
      }
      const coordinates = shape.getAttribute("points") ?? "";
      for (const pair of coordinates.split(";")) {
        const parts = pair.split(",").map(value => value.trim());
        if (parts.length !== 2 || !parts.every(value => /^-?(?:\d+\.?\d*|\.\d+)$/.test(value))) {
          throw new Error(`Invalid point coordinates in ${image.name}. Expected x,y.`);
        }
        const [x, y] = parts.map(Number);
        if (x < 0 || y < 0 || x >= image.width || y >= image.height) {
          throw new Error(`Point (${x}, ${y}) is outside ${image.name} (${image.width} × ${image.height}).`);
        }
        group.points.push({x, y, label: prompt === "include" ? 1 : 0});
      }
    }
    for (const group of groups.values()) {
      if (!group.points.some(point => point.label === 1)) {
        throw new Error(`“${group.label}” in ${image.name} needs at least one include point.`);
      }
    }
    return Array.from(groups.values());
  }

  function read(xmlText, images) {
    if (typeof xmlText !== "string" || !xmlText.trim()) {
      throw new Error("The XML file is empty. Choose a CVAT point annotation file.");
    }
    if (/<!DOCTYPE\b/i.test(xmlText)) throw new Error("Choose an annotation XML file without a DOCTYPE.");
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.querySelector("parsererror") || doc.documentElement.tagName !== "annotations") {
      throw new Error("Invalid CVAT XML. Expected an <annotations> root with image and point entries.");
    }
    const byPath = new Map(), byBase = new Map();
    for (const image of images) {
      const path = normalizedName(image.name);
      indexName(byPath, path, image);
      indexName(byBase, path.split("/").pop(), image);
    }

    const matched = [], used = new Set();
    let ignored = 0;
    for (const element of doc.documentElement.children) {
      if (element.tagName !== "image") continue;
      const path = normalizedName(element.getAttribute("name"));
      const image = byPath.has(path) ? byPath.get(path) : byBase.get(path.split("/").pop());
      if (image === null) {
        throw new Error(`Several images match “${path}”. Use unique filenames or exact relative paths.`);
      }
      if (!image || image.status !== "pending" || image.count !== 0) {
        ignored++;
        continue;
      }
      if (used.has(image.id)) throw new Error(`Multiple XML entries match ${image.name}. Use one entry per image.`);
      used.add(image.id);
      checkSize(element, image);
      const groups = readGroups(element, image);
      matched.push({id: image.id, groups, skipped: groups.length === 0});
    }
    if (!matched.length) {
      throw new Error("No untouched images matched. Check filenames and load the matching images before importing.");
    }
    return {matched, ignored};
  }

  return {read};
})();
