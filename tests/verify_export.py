"""Independently check .checks/download.zip after running tests/workflow.cjs."""

import csv
import io
import json
import math
from pathlib import Path
import struct
import xml.etree.ElementTree as ET
from zipfile import ZipFile
import zlib


ARCHIVE = Path(__file__).resolve().parents[1] / ".checks" / "download.zip"
CSV_KEYS = {
    "area": "area_px", "cx": "centroid_x_px", "cy": "centroid_y_px",
    "x": "bbox_x", "y": "bbox_y", "width": "bbox_width", "height": "bbox_height",
    "perimeter": "perimeter_px", "aspect": "aspect_ratio", "coverage": "coverage_percent",
    "circularity": "circularity", "pos_x": "pos_x", "pos_y": "pos_y",
}


def decode_png(data, width, height):
    """Read the exporter's non-interlaced 8-bit grayscale PNG, verifying each chunk."""
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    offset = 8
    chunks = []
    while offset < len(data):
        size, kind = struct.unpack_from(">I4s", data, offset)
        start = offset + 8
        end = start + size
        checksum, = struct.unpack_from(">I", data, end)
        assert zlib.crc32(data[offset + 4:end]) == checksum, kind
        chunks.append((kind, data[start:end]))
        offset = end + 4
    assert chunks[0] == (b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
    assert chunks[-1] == (b"IEND", b"")
    pixels = zlib.decompress(b"".join(block for kind, block in chunks if kind == b"IDAT"))
    stride = width + 1
    assert len(pixels) == stride * height
    assert not any(pixels[::stride]), "Expected unfiltered PNG scanlines"
    rows = [pixels[i + 1:i + stride] for i in range(0, len(pixels), stride)]
    assert set(b"".join(rows)) == {0, 255}, "Expected binary foreground and background"
    return rows


def measure(rows):
    """Compute centroids from axis projections and perimeter from intensity transitions."""
    height, width = len(rows), len(rows[0])
    columns = list(map(bytes, zip(*rows)))
    counts_x = [column.count(255) for column in columns]
    counts_y = [row.count(255) for row in rows]
    area = sum(counts_y)
    cx = sum(i * n for i, n in enumerate(counts_x)) / area
    cy = sum(i * n for i, n in enumerate(counts_y)) / area
    xs = [x for x, n in enumerate(counts_x) if n]
    ys = [y for y, n in enumerate(counts_y) if n]
    w, h = xs[-1] - xs[0] + 1, ys[-1] - ys[0] + 1
    perimeter = sum(
        a != b for line in rows + columns for a, b in zip(b"\0" + line, line + b"\0")
    )
    return {
        "area": area, "cx": cx, "cy": cy, "x": xs[0], "y": ys[0], "width": w, "height": h,
        "pos_x": cx - width / 2, "pos_y": height / 2 - cy,
        "coverage": area / (width * height) * 100, "aspect": w / h,
        "perimeter": perimeter, "circularity": 4 * math.pi * area / perimeter**2,
    }


def check_points(xml, images):
    assert xml.tag == "annotations" and xml.findtext("version") == "1.1"
    assert int(xml.findtext("meta/task/size")) == len(images)
    entries = xml.findall("image")
    assert [entry.get("name") for entry in entries] == [image["name"] for image in images[:3]]
    for image, entry in zip(images, entries):
        assert (int(entry.get("width")), int(entry.get("height"))) == (image["width"], image["height"])
        expected = []
        for group, obj in enumerate(image["objects"], 1):
            for p in obj["points"]:
                assert p["label"] in (0, 1)
                assert 0 <= p["x"] < image["width"] and 0 <= p["y"] < image["height"]
                expected.append((group, obj["label"], "include" if p["label"] else "exclude",
                                 (p["x"], p["y"])))
        actual = [
            (int(node.get("group_id")), node.get("label"),
             node.findtext("attribute[@name='prompt']"), tuple(map(float, node.get("points").split(","))))
            for node in entry.findall("points")
        ]
        assert sorted(actual) == sorted(expected), image["name"]


def main():
    with ZipFile(ARCHIVE) as archive:
        assert archive.testzip() is None
        images = json.loads(archive.read("manifest.json"))["images"]
        assert [(image["name"], image["status"]) for image in images] == [
            ("Monarch.png", "done"), ("Blue morpho.png", "done"),
            ("Swallowtail.png", "skipped"), ("Bumblebee.png", "pending"),
        ]
        objects = [image["objects"] for image in images]
        assert [[o["label"] for o in group] for group in objects] == [["Butterfly"], ["Wing", "Leaf"], [], []]
        assert [p["label"] for p in objects[1][0]["points"]] == [1, 0, 1]
        assert len(objects[1][0]["box"]) == 4 and not objects[1][1]["points"]
        check_points(ET.fromstring(archive.read("annotations.xml")), images)

        records = list(csv.DictReader(io.StringIO(archive.read("measurements.csv").decode("utf-8-sig"))))
        by_mask = {record["mask_file"]: record for record in records}
        assert len(by_mask) == len(records) == 3
        assert sorted(archive.namelist()) == sorted([*by_mask, "annotations.xml", "measurements.csv", "manifest.json"])
        for index, image in enumerate(images, 1):
            width, height = image["width"], image["height"]
            assert (width, height) == (760, 504)
            for obj in image["objects"]:
                path = obj["mask"]
                record = by_mask.pop(path)
                assert int(record["image_index"]) == index and record["filename"] == image["name"]
                assert record["object_id"] == obj["id"] and record["label"] == obj["label"]
                assert record["status"] == image["status"]
                assert (int(record["image_width"]), int(record["image_height"])) == (width, height)
                rows = decode_png(archive.read(path), width, height)
                stats = measure(rows)
                for key, column in CSV_KEYS.items():
                    assert math.isclose(stats[key], float(record[column]), abs_tol=1e-10), (path, column)
                    assert math.isclose(stats[key], obj["measurements"][key], abs_tol=1e-10), (path, key)
                if obj["label"] == "Butterfly":
                    assert stats["area"] == 131636
                if obj["label"] == "Wing":
                    assert rows[451][55] == 255 and rows[451][100] == 0, "Brush corrections missing"
        assert not by_mask
    print("PASS: three binary masks, CSV and JSON measurements, CVAT prompts and review statuses.")


if __name__ == "__main__":
    main()
