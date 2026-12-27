// Annotation exports run entirely on-device. A mask may contain either 1 or 255 as foreground.
"use strict";
const AnnotationIO = (() => {
  const encoder = new TextEncoder();

  function measure(mask, width, height) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
        width <= 0 || height <= 0 || mask.length !== width * height) {
      throw new Error("The mask must match the original image dimensions.");
    }

    let area = 0, sumX = 0, sumY = 0, perimeter = 0;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!mask[i]) continue;
        area++;
        sumX += x;
        sumY += y;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);

        // Each pixel contributes four edges, minus both copies of every shared edge.
        perimeter += 4;
        if (x > 0 && mask[i - 1]) perimeter -= 2;
        if (y > 0 && mask[i - width]) perimeter -= 2;
      }
    }
    const boxWidth = area ? right - left + 1 : 0;
    const boxHeight = area ? bottom - top + 1 : 0;
    return {
      area, cx: area ? sumX / area : 0, cy: area ? sumY / area : 0,
      x: area ? left : 0, y: area ? top : 0, width: boxWidth, height: boxHeight,
      perimeter, circularity: area ? 4 * Math.PI * area / (perimeter * perimeter) : 0,
      aspect: area ? boxWidth / boxHeight : 0,
      coverage: 100 * area / mask.length,
    };
  }

  // Both the PNG chunks and stored ZIP entries use the standard IEEE CRC-32.
  const crcTable = Uint32Array.from({length: 256}, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit++) {
      value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    }
    return value;
  });
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 0xff];
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function pngChunk(kind, data) {
    const bytes = new Uint8Array(data.length + 12);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, data.length);
    bytes.set(encoder.encode(kind), 4);
    bytes.set(data, 8);
    view.setUint32(bytes.length - 4, crc32(bytes.subarray(4, -4)));
    return bytes;
  }

  async function maskPNG(mask, width, height) {
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    header[8] = 8; // Eight bits per pixel, grayscale, no alpha or palette.
    const scanlines = new Uint8Array((width + 1) * height);
    for (let y = 0; y < height; y++) {
      const offset = y * (width + 1) + 1; // The leading filter byte is zero.
      for (let x = 0; x < width; x++) {
        scanlines[offset + x] = mask[y * width + x] ? 255 : 0;
      }
    }
    const deflated = new Blob([scanlines]).stream().pipeThrough(new CompressionStream("deflate"));
    const compressed = new Uint8Array(await new Response(deflated).arrayBuffer());
    const png = new Blob([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk("IHDR", header),
      pngChunk("IDAT", compressed),
      pngChunk("IEND", new Uint8Array()),
    ]);
    return new Uint8Array(await png.arrayBuffer());
  }

  // Store the already-compressed PNGs directly. Fail before overflowing classic ZIP fields.
  function makeZip(files) {
    if (files.length >= 65535) throw new Error("Too many files for a single ZIP. Export a smaller set.");
    const body = [], directory = [];
    let offset = 0, directorySize = 0;
    for (const {name, bytes} of files) {
      const path = encoder.encode(name);
      const header = new Uint8Array(30 + path.length);
      const local = new DataView(header.buffer);
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(12, 0x0021, true); // Reproducible timestamp, 1980-01-01
      local.setUint32(14, crc32(bytes), true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, path.length, true);
      header.set(path, 30);
      body.push(header, bytes);

      const entry = new Uint8Array(46 + path.length);
      const record = new DataView(entry.buffer);
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 20, true);
      entry.set(header.subarray(4, 30), 6);
      record.setUint32(42, offset, true);
      entry.set(path, 46);
      directory.push(entry);
      directorySize += entry.length;
      offset += header.length + bytes.length;
      if (offset + directorySize + 22 >= 0xffffffff) {
        throw new Error("The archive exceeds the 4 GB limit. Export a smaller set.");
      }
    }
    const end = new Uint8Array(22);
    const footer = new DataView(end.buffer);
    footer.setUint32(0, 0x06054b50, true);
    footer.setUint16(8, files.length, true);
    footer.setUint16(10, files.length, true);
    footer.setUint32(12, directorySize, true);
    footer.setUint32(16, offset, true);
    return new Blob([...body, ...directory, end], {type: "application/zip"});
  }

  function csvCell(value) {
    if (typeof value === "number") return String(value);
    let text = String(value ?? "");
    // A leading quote disarms formula-like user input in spreadsheet applications.
    if (/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }

  function xml(value) {
    return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;").replaceAll("'", "&apos;")
      .replaceAll("\r", "&#13;").replaceAll("\n", "&#10;").replaceAll("\t", "&#9;");
  }

  function pointXML(images) {
    const labels = new Set(images.flatMap(image => image.objects.map(obj => obj.label)));
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<annotations><version>1.1</version><meta><task>',
      `<name>AnnotateLab</name><size>${images.length}</size><mode>annotation</mode><labels>`,
    ];
    for (const name of labels) {
      lines.push(
        `<label><name>${xml(name)}</name><type>points</type>`,
        '<attributes><attribute><name>prompt</name><mutable>False</mutable>',
        '<input_type>select</input_type><default_value>include</default_value>',
        '<values>include\nexclude</values></attribute></attributes></label>',
      );
    }
    lines.push("</labels></task></meta>");
    for (const [index, image] of images.entries()) {
      // Empty image tags mean "skipped". Keep brush-only results in the PNGs.
      const groups = image.objects.filter(o => o.points.some(p => p.label === 1));
      if (!groups.length && image.status !== "skipped") continue;
      lines.push(`<image id="${index}" name="${xml(image.name)}" width="${image.width}" height="${image.height}">`);
      for (const [objectIndex, obj] of groups.entries()) {
        const points = [...obj.points].sort((a, b) => b.label - a.label);
        for (const point of points) {
          const xy = `${point.x},${point.y}`;
          const prompt = point.label === 1 ? "include" : "exclude";
          lines.push(
            `<points label="${xml(obj.label)}" source="manual" occluded="0" group_id="${objectIndex + 1}" points="${xy}" z_order="0">`,
            `<attribute name="prompt">${prompt}</attribute></points>`,
          );
        }
      }
      lines.push("</image>");
    }
    lines.push("</annotations>");
    return lines.join("\n");
  }

  function slug(text) {
    return String(text).replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 64) || "object";
  }

  async function exportZip(images) {
    const files = [];
    const csv = [
      "image_index,filename,status,object_id,label,mask_file,image_width,image_height,area_px,centroid_x_px,centroid_y_px,pos_x,pos_y,bbox_x,bbox_y,bbox_width,bbox_height,perimeter_px,circularity,aspect_ratio,coverage_percent",
    ];
    const manifest = {
      version: 1,
      coordinates: {
        pixels: "Zero-based column and row from top left, y increases down.",
        centered: "pos_x = centroid_x - image_width / 2, pos_y = image_height / 2 - centroid_y.",
        perimeter: "Number of exposed pixel edges, including holes.",
        masks: "Eight-bit grayscale PNG at native resolution. Foreground 255, background 0.",
      },
      images: [],
    };
    for (const [index, image] of images.entries()) {
      const {name, width, height, status} = image;
      const item = {name, width, height, status, objects: []};
      const base = slug(name.replace(/\.[^.]+$/, ""));
      for (const [objectIndex, object] of image.objects.entries()) {
        const {id, label, mask, points = [], box = null, color, strokes = []} = object;
        const stats = measure(mask, width, height);
        if (!stats.area) throw new Error(`Empty mask for ${label} in ${name}. Review it before exporting.`);
        const prefix = String(index + 1).padStart(4, "0");
        const path = `masks/${prefix}_${base}_${objectIndex + 1}_${slug(label)}.png`;
        files.push({name: path, bytes: await maskPNG(mask, width, height)});
        const pos_x = stats.cx - width / 2, pos_y = height / 2 - stats.cy;
        item.objects.push({id, label, color, points, box, strokes, mask: path, measurements: {...stats, pos_x, pos_y}});
        csv.push([
          index + 1, name, status, id, label, path, width, height, stats.area, stats.cx, stats.cy,
          pos_x, pos_y, stats.x, stats.y, stats.width, stats.height, stats.perimeter,
          stats.circularity, stats.aspect, stats.coverage,
        ].map(csvCell).join(","));
      }
      manifest.images.push(item);
    }
    files.push(
      {name: "measurements.csv", bytes: encoder.encode(csv.join("\r\n") + "\r\n")},
      {name: "annotations.xml", bytes: encoder.encode(pointXML(manifest.images))},
      {name: "manifest.json", bytes: encoder.encode(JSON.stringify(manifest, null, 2))},
    );
    return makeZip(files);
  }

  return {measure, exportZip, crc32};
})();
