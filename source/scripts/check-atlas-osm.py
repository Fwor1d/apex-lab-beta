"""Offline provenance audit. Pass a directory containing the original .osm snapshots."""

import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import xml.etree.ElementTree as ET


def verify(snapshot, features):
    root = ET.parse(snapshot).getroot()
    nodes = {
        n.get("id"): (float(n.get("lon")), float(n.get("lat")))
        for n in root.iter("node")
    }
    ways = {w.get("id"): w for w in root.iter("way")}
    for feature in features:
        info = feature["properties"]
        edges = set()
        for ident in info["source"]["wayIds"]:
            points = [nodes[n.get("ref")] for n in ways[ident].iter("nd")]
            edges.update(zip(points, points[1:]))
        line = list(map(tuple, feature["geometry"]["coordinates"]))
        if len(line) < 3 or line[0] != line[-1]:
            raise ValueError(f"{info['id']}: unclosed loop")
        for i, (a, b) in enumerate(zip(line, line[1:])):
            if (a, b) not in edges and (b, a) not in edges:
                raise ValueError(f"{info['id']}: unsupported edge {i}")
        print(f"PASS {info['id']} ({len(line) - 1} edges)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshots", type=Path)
    args = parser.parse_args()
    snapshots = {
        sha256(f.read_bytes()).hexdigest(): f for f in args.snapshots.glob("*.osm")
    }
    app = Path(__file__).resolve().parents[1] / "app"
    catalog = json.loads((app / "atlas/catalog.json").read_text(encoding="utf-8"))
    groups = defaultdict(list)
    for track in catalog["tracks"]:
        for layout in track["layouts"]:
            if not layout["file"].startswith("atlas/"):
                continue
            feature = json.loads((app / layout["file"]).read_text(encoding="utf-8"))
            source = feature["properties"]["source"]
            digest = source["sourceSha256"]
            if digest not in snapshots:
                raise SystemExit(f"Missing snapshot {digest} for {layout['id']}")
            groups[snapshots[digest]].append(feature)
    for snapshot, features in groups.items():
        verify(snapshot, features)


if __name__ == "__main__":
    main()
