"""Extract Factorio item/fluid icons into 2048x2048 texture atlas(es) + manifest.js.

Reads icons directly from a local Factorio installation (base, space-age, and optional
official expansion data folders: quality, recycler, elevated-rails), crops the 64x64
base mipmap from 120x64 strips, packs them into power-of-two RGBA atlas PNGs with 2px
transparent padding, and generates wallpaper/manifest.js for file://-safe loading inside
Wallpaper Engine.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path
from typing import Dict, List, Tuple

from PIL import Image

DEFAULT_FACTORIO_DATA = Path(r"C:\Program Files (x86)\Steam\steamapps\common\Factorio\data")
REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PRESETS_PATH = REPO_ROOT / "scripts" / "presets.json"
DEFAULT_WALLPAPER_DIR = REPO_ROOT / "wallpaper"

ICON_SIZE = 64
PADDING = 2
CELL_STRIDE = ICON_SIZE + PADDING * 2  # 68px per cell (2px transparent border around each icon)
ATLAS_SIZE = 2048
COLS_PER_ATLAS = ATLAS_SIZE // CELL_STRIDE  # 30
ICONS_PER_ATLAS = COLS_PER_ATLAS * COLS_PER_ATLAS  # 900

EXCLUDED_SUFFIXES = (
    "-light",
    "-mask",
    "-corpse",
    "-remnants",
    "-stump",
    "-dark-background",
)

EXCLUDED_PREFIXES = (
    "starmap-",
    "factorio-logo-",
    "factorio-space-age-logo-",
    "crash-site-",
    "legacy-",
    "tree-0",
)

EXCLUDED_EXACT = {
    "explosion",
    "info",
    "list-dot",
    "remnants",
    "small-scorchmark",
    "water-wube",
    "spidertron-tintable",
    "recycling-top",
    "planet-route",
    "fish-entity",
    "lightning",
    # Editor / debug-only or non-gameplay items
    "loader",
    "fast-loader",
    "express-loader",
    "turbo-loader",
    "linked-belt",
    "linked-chest-icon",
    "infinity-chest",
    "heat-interface",
    "market",
    "coin",
    "cargo-unloading-bay",
    "space-platform-surface",
    "copy-paste-tool",
    "cut-paste-tool",
}

VARIANT_RE = re.compile(r"^(.+)-([1-5])$")


def should_exclude(stem: str, all_stems_in_source: set[str]) -> bool:
    if stem in EXCLUDED_EXACT:
        return True
    if any(stem.startswith(prefix) for prefix in EXCLUDED_PREFIXES):
        return True
    if any(stem.endswith(suffix) for suffix in EXCLUDED_SUFFIXES):
        return True

    # Exclude numbered belt/item visual variations (e.g., scrap-1..5, iron-ore-1..3)
    # while keeping real tiered items (assembling-machine-1..3, *-module-2..3).
    match = VARIANT_RE.match(stem)
    if match:
        base_name = match.group(1)
        if base_name in all_stems_in_source and not base_name.endswith("-module"):
            return True

    return False


def extract_icon_64(path: Path) -> Image.Image:
    """Load an icon PNG and return a clean 64x64 RGBA image."""
    with Image.open(path) as img:
        rgba = img.convert("RGBA")
        w, h = rgba.size

        if w == 120 and h == 64:
            # Standard Factorio 4-mipmap horizontal strip (64, 32, 16, 8)
            return rgba.crop((0, 0, ICON_SIZE, ICON_SIZE))
        if w == ICON_SIZE and h == ICON_SIZE:
            return rgba.copy()
        if w > h and h == ICON_SIZE:
            return rgba.crop((0, 0, ICON_SIZE, ICON_SIZE))
        if w == h and w > ICON_SIZE:
            return rgba.resize((ICON_SIZE, ICON_SIZE), Image.Resampling.LANCZOS)

        # Fallback: fit inside 64x64 preserving aspect ratio
        fitted = Image.new("RGBA", (ICON_SIZE, ICON_SIZE), (0, 0, 0, 0))
        rgba.thumbnail((ICON_SIZE, ICON_SIZE), Image.Resampling.LANCZOS)
        ox = (ICON_SIZE - rgba.width) // 2
        oy = (ICON_SIZE - rgba.height) // 2
        fitted.paste(rgba, (ox, oy))
        return fitted


def collect_icons_from_dir(icons_dir: Path, source_name: str) -> List[Tuple[str, Path, str]]:
    """Collect (stem, file_path, source_name) from root and fluid/ subdirectory."""
    if not icons_dir.exists():
        return []

    # Collect root PNGs first, then fluid/ PNGs (fluid/ wins on duplicate like lithium-brine
    # so the fluid droplet icon is preferred over the resource patch sprite if desired, or
    # keep root and let fluid override only when stem collides).
    candidates: Dict[str, Path] = {}

    for png in sorted(icons_dir.glob("*.png")):
        candidates[png.stem] = png

    fluid_dir = icons_dir / "fluid"
    if fluid_dir.is_dir():
        for png in sorted(fluid_dir.glob("*.png")):
            candidates[png.stem] = png

    all_stems = set(candidates.keys())
    collected: List[Tuple[str, Path, str]] = []
    for stem in sorted(candidates.keys()):
        if should_exclude(stem, all_stems):
            continue
        collected.append((stem, candidates[stem], source_name))
    return collected


def build_atlases(
    icon_entries: List[Tuple[str, Path, str]],
    presets_data: dict,
    out_wallpaper_dir: Path,
) -> dict:
    assets_dir = out_wallpaper_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)

    # Remove stale atlas files from previous runs
    for old_atlas in assets_dir.glob("atlas_*.png"):
        old_atlas.unlink()

    # Build reverse preset lookup: item_id -> list[preset_key]
    preset_defs = presets_data.get("presets", {})
    item_to_presets: Dict[str, List[str]] = {}
    for preset_key, preset_info in preset_defs.items():
        for item_id in preset_info.get("items", []):
            item_to_presets.setdefault(item_id, []).append(preset_key)

    total_icons = len(icon_entries)
    atlas_count = max(1, math.ceil(total_icons / ICONS_PER_ATLAS))
    atlas_files: List[str] = []
    manifest_items: List[dict] = []

    for atlas_idx in range(atlas_count):
        chunk = icon_entries[atlas_idx * ICONS_PER_ATLAS : (atlas_idx + 1) * ICONS_PER_ATLAS]
        atlas_img = Image.new("RGBA", (ATLAS_SIZE, ATLAS_SIZE), (0, 0, 0, 0))

        for local_idx, (stem, png_path, source_name) in enumerate(chunk):
            col = local_idx % COLS_PER_ATLAS
            row = local_idx // COLS_PER_ATLAS
            x = col * CELL_STRIDE + PADDING
            y = row * CELL_STRIDE + PADDING

            icon_64 = extract_icon_64(png_path)
            atlas_img.paste(icon_64, (x, y))

            manifest_items.append(
                {
                    "id": stem,
                    "source": source_name,
                    "atlas": atlas_idx,
                    "x": x,
                    "y": y,
                    "w": ICON_SIZE,
                    "h": ICON_SIZE,
                    "presets": item_to_presets.get(stem, []),
                }
            )

        atlas_filename = f"atlas_{atlas_idx}.png"
        atlas_path = assets_dir / atlas_filename
        atlas_img.save(atlas_path, format="PNG", optimize=True)
        atlas_files.append(f"assets/{atlas_filename}")

    # Validate presets against discovered icons
    found_ids = {item["id"] for item in manifest_items}
    missing_report: Dict[str, List[str]] = {}
    for preset_key, preset_info in preset_defs.items():
        missing = [item_id for item_id in preset_info.get("items", []) if item_id not in found_ids]
        if missing:
            missing_report[preset_key] = missing

    manifest = {
        "version": 1,
        "iconSize": ICON_SIZE,
        "padding": PADDING,
        "atlasSize": ATLAS_SIZE,
        "atlases": atlas_files,
        "presets": {
            key: {"label": info.get("label", key), "count": sum(1 for i in manifest_items if key in i["presets"])}
            for key, info in preset_defs.items()
        },
        "items": manifest_items,
    }

    manifest_js_path = out_wallpaper_dir / "manifest.js"
    js_payload = (
        "// Auto-generated by scripts/prepare_icons.py — do not edit manually.\n"
        f"window.FACTORIO_MANIFEST = {json.dumps(manifest, separators=(',', ':'))};\n"
    )
    manifest_js_path.write_text(js_payload, encoding="utf-8")

    return {
        "total_icons": total_icons,
        "atlas_files": atlas_files,
        "manifest_js": manifest_js_path,
        "missing_report": missing_report,
        "preset_counts": {k: v["count"] for k, v in manifest["presets"].items()},
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build Factorio texture atlases and manifest.js for Wallpaper Engine.")
    parser.add_argument(
        "--factorio-data",
        type=Path,
        default=DEFAULT_FACTORIO_DATA,
        help="Path to Factorio's data directory (used to auto-locate base, space-age, quality, recycler, elevated-rails).",
    )
    parser.add_argument("--base-dir", type=Path, default=None, help="Explicit path to base/graphics/icons.")
    parser.add_argument("--space-age-dir", type=Path, default=None, help="Explicit path to space-age/graphics/icons.")
    parser.add_argument("--presets", type=Path, default=DEFAULT_PRESETS_PATH, help="Path to presets.json.")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_WALLPAPER_DIR, help="Output wallpaper directory.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()

    if not args.presets.exists():
        print(f"ERROR: Presets file not found: {args.presets}", file=sys.stderr)
        return 1

    presets_data = json.loads(args.presets.read_text(encoding="utf-8"))

    sources: List[Tuple[str, Path]] = [
        ("base", args.base_dir or (args.factorio_data / "base" / "graphics" / "icons")),
        ("space-age", args.space_age_dir or (args.factorio_data / "space-age" / "graphics" / "icons")),
        ("quality", args.factorio_data / "quality" / "graphics" / "icons"),
        ("recycler", args.factorio_data / "recycler" / "graphics" / "icons"),
        ("elevated-rails", args.factorio_data / "elevated-rails" / "graphics" / "icons"),
    ]

    deduped: Dict[str, Tuple[str, Path, str]] = {}
    for source_name, icons_dir in sources:
        if not icons_dir.exists():
            if source_name == "base":
                print(f"ERROR: Base icons directory not found: {icons_dir}", file=sys.stderr)
                return 1
            print(f"[INFO] Optional directory not found (skipping): {icons_dir}")
            continue

        found = collect_icons_from_dir(icons_dir, source_name)
        print(f"[OK] {source_name:<15} -> {len(found):>3} icons from {icons_dir}")
        for entry in found:
            stem = entry[0]
            # Keep first occurrence or allow space-age/expansion to add new stems
            if stem not in deduped:
                deduped[stem] = entry

    icon_entries = [deduped[k] for k in sorted(deduped.keys())]
    if not icon_entries:
        print("ERROR: No icons collected.", file=sys.stderr)
        return 1

    result = build_atlases(icon_entries, presets_data, args.out_dir)

    print(f"\nBuilt {len(result['atlas_files'])} atlas(es) for {result['total_icons']} icons:")
    for rel_atlas in result["atlas_files"]:
        full_atlas = args.out_dir / rel_atlas
        size_kb = full_atlas.stat().st_size / 1024
        print(f"  - {full_atlas} ({size_kb:.1f} KB)")
    print(f"  - {result['manifest_js']}")

    print("\nPreset counts:")
    for key, count in result["preset_counts"].items():
        print(f"  - {key:<20} {count:>3} icons")

    if result["missing_report"]:
        print("\n[WARNING] Some items listed in presets.json were not found:")
        for preset_key, missing in result["missing_report"].items():
            print(f"  - {preset_key}: {', '.join(missing)}")
    else:
        print("\n[OK] All preset items verified with zero missing entries!")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
