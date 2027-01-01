#!/usr/bin/env python3
"""
Extracts luminous 3D LED drone point clouds from the 11 Act 4 storyboard renders
(1.jpg ~ 11.jpg) using Pillow + pure Python.

Outputs:
  public/data/act4-drones-11cuts.json

Each cut stores compact 7-tuples:
  [nx, ny, nz, r, g, b, contour]
where:
  nx in [-1, 1] (left -> right)
  ny in [-1, 1] (bottom -> top)
  nz in [-1, 1] (volumetric 3D depth)
  r, g, b in [0..255]
  contour in {0, 1} (1 = silhouette/edge/peak drone for additive bloom pass)
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import sys
from typing import Dict, List, Tuple

from PIL import Image

# (key, filename, target_points, max_y_frac, min_lum_neutral, min_sat_delta)
CUT_SPECS: List[Tuple[str, str, int, float, int, int]] = [
    ("cut_01", "1.jpg",  2600, 0.93, 145, 34),  # 심연의 울림 (수면 붉은 파동 + 이중 나선)
    ("cut_02", "2.jpg",  2800, 0.86, 130, 32),  # 절벽 앞의 낙담 (황금 발판 + 산양 + 붉은 절벽)
    ("cut_03", "3.jpg",  2900, 0.72, 145, 36),  # 거대한 붉은 절벽 (절벽 + 붉은 폭포 + 레이저)
    ("cut_04", "4.jpg",  2600, 0.72, 140, 34),  # 소원의 유성우 (황금 유성우 + 붉은 절벽)
    ("cut_05", "5.jpg",  2900, 0.72, 132, 32),  # 연대의 다리 형성 (양 떼 아치 다리 + 붉은 절벽)
    ("cut_06", "6.jpg",  2800, 0.72, 132, 32),  # 산 넘어 산 (1절벽 산양·양떼 + 2절벽)
    ("cut_07", "7.jpg",  3000, 0.77, 132, 28),  # 고래의 응원 (푸른 혹등고래 + 산양 + 양떼 + 절벽)
    ("cut_08", "8.jpg",  2800, 0.70, 135, 34),  # 질주와 도약 (도약 산양 + 레이저 + 불꽃)
    ("cut_09", "9.jpg",  3000, 0.70, 132, 28),  # 하늘을 가르는 비상 (산양 + 고래 동반 비상 + 불꽃)
    ("cut_10", "10.jpg", 3000, 0.70, 135, 34),  # '2027' 정상 착지 (입체 붉은 2027 + 산양 착지)
    ("cut_11", "11.jpg", 3100, 0.77, 138, 34),  # 붉은 양의 해 피날레 (2027 + 산양 + 나이아가라 + 축포)
]

DEFAULT_INPUT_DIR = "./assets/act4-storyboard"
DEFAULT_OUT_JSON = "public/data/act4-drones-11cuts.json"


def classify_luminous_pixel(
    r: int, g: int, b: int, min_lum_neutral: int, min_sat_delta: int
) -> Tuple[bool, float, str]:
    """Return (is_drone, energy_score, semantic_kind)."""
    mx = max(r, g, b)
    mn = min(r, g, b)
    sat = mx - mn
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Reject dark sky / dark ocean
    if mx < 52:
        return False, 0.0, "bg"

    # Reject bottom-sky dark cool-gray bridge steel & distant city haze
    if sat < 24 and lum < min_lum_neutral:
        return False, 0.0, "bg"

    # 1. Vivid Cyan / Blue (Humpback whale & sea-magic aura)
    if b >= 105 and (b - r) >= min_sat_delta - 4:
        score = (b / 255.0) * 1.15 + ((b - r) / 255.0) * 0.9
        return True, score, "blue"

    # 2. Vivid Red / Crimson (Red cliff, 2027, red lasers, deep wave)
    if r >= 92 and (r - max(g, b)) >= min_sat_delta:
        score = (r / 255.0) * 1.05 + ((r - max(g, b)) / 255.0) * 0.85
        return True, score, "red"

    # 3. Warm Gold / Amber (Horns, sheep glow, meteors, golden platform, Niagara)
    if r >= 130 and g >= 92 and (r - b) >= min_sat_delta:
        score = (lum / 255.0) * 1.1 + ((r - b) / 255.0) * 0.7
        return True, score, "gold"

    # 4. Crisp White / Silver (Mountain goat hero, sheep highlights, bright bursts)
    if lum >= min_lum_neutral:
        score = (lum / 255.0) * 1.25
        return True, score, "white"

    return False, 0.0, "bg"


def estimate_depth_z(
    nx: float,
    ny: float,
    r: int,
    g: int,
    b: int,
    kind: str,
    edge_strength: float,
    rng: random.Random,
) -> float:
    """Estimate volumetric 3D depth nz in [-1, 1] from semantic color layer and luminance relief."""
    lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
    # Slight shell curvature (brighter interior bulges forward, edges curve back)
    shell = (1.0 - min(1.0, edge_strength)) * 0.32 * (1.0 if rng.random() > 0.35 else -0.65)
    jitter = (rng.random() - 0.5) * 0.14

    if kind == "white":
        # Hero goat / bright sheep foreground volume
        base = 0.28 + (lum - 0.5) * 0.42
    elif kind == "blue":
        # Humpback whale volumetric body
        base = 0.22 + (lum - 0.45) * 0.48
    elif kind == "gold":
        # Golden sheep bridge / meteors / Niagara
        base = 0.08 + (lum - 0.5) * 0.38
    else:
        # Red cliff / 3D 2027 sculpted relief
        base = -0.22 + (lum - 0.35) * 0.58 + math.sin(nx * 4.5 + ny * 2.5) * 0.12

    return max(-0.98, min(0.98, base + shell + jitter))


def extract_cut(
    img_path: str,
    target_points: int,
    max_y_frac: float,
    min_lum_neutral: int,
    min_sat_delta: int,
    seed: int,
    work_w: int = 384,
) -> Dict[str, object]:
    rng = random.Random(seed)
    im = Image.open(img_path).convert("RGB")
    orig_w, orig_h = im.size
    aspect = round(orig_w / max(1, orig_h), 4)
    work_h = max(1, round(orig_h * (work_w / orig_w)))
    im = im.resize((work_w, work_h), Image.Resampling.BILINEAR)
    px = im.load()

    max_y = int(work_h * max_y_frac)
    wm_x = int(work_w * 0.91)
    wm_y = int(work_h * 0.83)

    # First pass: luminance & mask grid
    mask = [[False] * work_w for _ in range(work_h)]
    energy_grid = [[0.0] * work_w for _ in range(work_h)]
    kind_grid = [["bg"] * work_w for _ in range(work_h)]

    for y in range(max_y):
        row_mask = mask[y]
        row_e = energy_grid[y]
        row_k = kind_grid[y]
        for x in range(work_w):
            # Mask out bottom-right watermark star
            if x >= wm_x and y >= wm_y:
                continue
            r, g, b = px[x, y]
            ok, score, kind = classify_luminous_pixel(r, g, b, min_lum_neutral, min_sat_delta)
            if ok:
                row_mask[x] = True
                row_e[x] = score
                row_k[x] = kind

    # Second pass: compute contour / local peak candidates
    contour_candidates: List[Tuple[float, int, int, str]] = []
    body_candidates: List[Tuple[float, int, int, str]] = []

    for y in range(1, max_y - 1):
        row_m = mask[y]
        for x in range(1, work_w - 1):
            if not row_m[x]:
                continue
            # Count empty 4-neighbors (boundary edge)
            empty_n = (
                (0 if mask[y - 1][x] else 1)
                + (0 if mask[y + 1][x] else 1)
                + (0 if mask[y][x - 1] else 1)
                + (0 if mask[y][x + 1] else 1)
            )
            e = energy_grid[y][x]
            # Local luminance peak check (individual bright LED dot)
            is_peak = (
                e >= energy_grid[y - 1][x]
                and e >= energy_grid[y + 1][x]
                and e >= energy_grid[y][x - 1]
                and e >= energy_grid[y][x + 1]
                and e > 0.72
            )
            kind = kind_grid[y][x]
            if empty_n >= 1 or is_peak:
                contour_candidates.append((e + empty_n * 0.25, x, y, kind))
            else:
                body_candidates.append((e, x, y, kind))

    # Stratified grid sampling so points stay spatially balanced across the entire frame
    def sample_stratified(
        cands: List[Tuple[float, int, int, str]], quota: int, cell_px: int = 3
    ) -> List[Tuple[int, int, str, float]]:
        if not cands or quota <= 0:
            return []
        buckets: Dict[Tuple[int, int], List[Tuple[float, int, int, str]]] = {}
        for item in cands:
            _, x, y, _ = item
            key = (x // cell_px, y // cell_px)
            buckets.setdefault(key, []).append(item)

        picked: List[Tuple[int, int, str, float]] = []
        # Take highest-energy point per spatial cell first
        cell_keys = list(buckets.keys())
        rng.shuffle(cell_keys)
        primaries: List[Tuple[float, int, int, str]] = []
        overflow: List[Tuple[float, int, int, str]] = []
        for ck in cell_keys:
            b = buckets[ck]
            b.sort(key=lambda t: t[0], reverse=True)
            primaries.append(b[0])
            if len(b) > 1:
                overflow.extend(b[1:])

        primaries.sort(key=lambda t: t[0] + rng.random() * 0.22, reverse=True)
        for e, x, y, kind in primaries[:quota]:
            picked.append((x, y, kind, e))

        if len(picked) < quota and overflow:
            overflow.sort(key=lambda t: t[0] + rng.random() * 0.35, reverse=True)
            need = quota - len(picked)
            for e, x, y, kind in overflow[:need]:
                picked.append((x, y, kind, e))

        return picked

    contour_quota = int(target_points * 0.46)
    body_quota = target_points - contour_quota

    picked_contour = sample_stratified(contour_candidates, contour_quota, cell_px=3)
    picked_body = sample_stratified(body_candidates, body_quota, cell_px=4)

    # Top up if one pool fell short
    if len(picked_contour) + len(picked_body) < target_points:
        shortfall = target_points - (len(picked_contour) + len(picked_body))
        extra = sample_stratified(contour_candidates + body_candidates, shortfall, cell_px=2)
        picked_body.extend(extra)

    points: List[List[object]] = []
    # Normalize y relative to [0, max_y] so hero fills the sky stage cleanly
    half_w = work_w * 0.5
    half_y = max(1.0, max_y * 0.5)

    def append_pt(x: int, y: int, kind: str, is_contour: int) -> None:
        r, g, b = px[x, y]
        nx = round(((x + (rng.random() - 0.5) * 0.6) - half_w) / half_w, 3)
        ny = round((half_y - (y + (rng.random() - 0.5) * 0.6)) / half_y, 3)
        nz = round(estimate_depth_z(nx, ny, r, g, b, kind, 1.0 if is_contour else 0.25, rng), 3)
        points.append([nx, ny, nz, int(r), int(g), int(b), is_contour])

    for x, y, kind, _ in picked_contour:
        append_pt(x, y, kind, 1)
    for x, y, kind, _ in picked_body:
        append_pt(x, y, kind, 0)

    # Shuffle deterministically so prefix slices (low/mid perf tiers) remain spatially balanced
    rng.shuffle(points)
    return {
        "aspect": aspect,
        "points": points[:target_points],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract 11-cut Act 4 3D drone JSON from JPG renders.")
    parser.add_argument("--input-dir", default=DEFAULT_INPUT_DIR, help="Directory containing 1.jpg..11.jpg")
    parser.add_argument("--out", default=DEFAULT_OUT_JSON, help="Output JSON path")
    args = parser.parse_args()

    formations: Dict[str, object] = {}
    for idx, (key, fname, target_pts, max_y_frac, min_lum, min_sat) in enumerate(CUT_SPECS, start=1):
        img_path = os.path.join(args.input_dir, fname)
        if not os.path.isfile(img_path):
            print(f"[ERROR] Missing input image: {img_path}", file=sys.stderr)
            return 1
        entry = extract_cut(
            img_path=img_path,
            target_points=target_pts,
            max_y_frac=max_y_frac,
            min_lum_neutral=min_lum,
            min_sat_delta=min_sat,
            seed=202700 + idx,
        )
        formations[key] = entry
        pts = entry["points"]
        contour_cnt = sum(1 for p in pts if p[6] == 1)
        print(f"  {key} ({fname}): {len(pts)} pts (contour={contour_cnt}, aspect={entry['aspect']})")

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    payload = {
        "version": 2,
        "cuts": len(CUT_SPECS),
        "formations": formations,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))

    size_kb = os.path.getsize(args.out) / 1024.0
    print(f"Wrote {args.out} ({size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
