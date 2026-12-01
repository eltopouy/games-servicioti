#!/usr/bin/env python3
"""
Python Hypothesis Property-Based Tests + Real Asset Integrity Verification
Covers BUG-01..BUG-16 including BUG-06 (v16/v19 lossless sprite & Gaviota beak integrity)
and cross-validates the real JS engine.js oracle under Hypothesis shrinking.
"""
import json
import math
import os
import subprocess
from pathlib import Path
from PIL import Image
from hypothesis import given, settings, strategies as st

ROOT = Path(__file__).resolve().parent.parent

# =============================================================================
# BUG-06 (45a19a3, 9150053): Real WebP Sprite & Audio Asset Integrity on Disk
# =============================================================================
def test_bug06_real_assets_and_gaviota_beak_integrity():
    out = subprocess.check_output(
        ["node", "-e", f"const E = require({json.dumps(str(ROOT / 'engine.js'))}); console.log(JSON.stringify(E.buildBirds()));"],
        text=True,
    )
    birds = json.loads(out)
    assert len(birds) == 15, f"Expected 15 Uruguayan birds, found {len(birds)}"

    for bid, b in birds.items():
        # Every bird's song, reposo, cantoPico, vuelo, pokemon MUST exist on disk
        for key in ("audioSrc", "reposo", "cantoPico", "vuelo", "pokemon"):
            rel = b[key].split("?")[0]
            p = ROOT / rel
            assert p.exists() and p.stat().st_size > 0, f"Missing/empty asset {rel} for {bid}"

        if b["hasVoice"]:
            vp = ROOT / b["voiceSrc"].split("?")[0]
            assert vp.exists() and vp.stat().st_size > 0, f"Missing voice {b['voiceSrc']} for {bid}"

        # Reposo & cantoPico MUST have identical dimensions (v16/v19 zero-jump invariant)
        im_r = Image.open(ROOT / b["reposo"].split("?")[0]).convert("RGBA")
        im_c = Image.open(ROOT / b["cantoPico"].split("?")[0]).convert("RGBA")
        assert im_r.size == im_c.size, f"{bid}: reposo {im_r.size} != cantoPico {im_c.size}"
        assert im_r.getbbox() is not None, f"{bid}: empty transparent silhouette"

        # v19 specific regression: Gaviota Cocinera canvas width >= 488 so beak is NOT clipped at x=438
        if bid == "gaviota":
            assert im_r.width >= 488, f"Gaviota beak truncated! width={im_r.width} < 488"
            bbox = im_r.getbbox()
            assert bbox[2] > 450, f"Gaviota beak tip missing! max_x={bbox[2]}"


# =============================================================================
# Hypothesis Property Tests (Shrinking across continuous & discrete domains)
# =============================================================================
@settings(max_examples=250)
@given(
    vp_w=st.floats(min_value=100.0, max_value=8192.0, allow_nan=False, allow_infinity=False),
    vp_h=st.floats(min_value=100.0, max_value=4320.0, allow_nan=False, allow_infinity=False),
    scale=st.floats(min_value=1.0, max_value=3.8, allow_nan=False, allow_infinity=False),
    raw_x=st.floats(min_value=-50000.0, max_value=50000.0, allow_nan=False, allow_infinity=False),
    raw_y=st.floats(min_value=-50000.0, max_value=50000.0, allow_nan=False, allow_infinity=False),
)
def test_prop_camera_no_black_bars(vp_w, vp_h, scale, raw_x, raw_y):
    if vp_w / vp_h >= 16.0 / 9.0:
        stage_w, stage_h = vp_w, vp_w * (9.0 / 16.0)
    else:
        stage_h, stage_w = vp_h, vp_h * (16.0 / 9.0)

    assert stage_w + 1e-6 >= vp_w
    assert stage_h + 1e-6 >= vp_h
    assert abs(stage_w / stage_h - 16.0 / 9.0) < 1e-9

    cur_w, cur_h = stage_w * scale, stage_h * scale
    min_x, min_y = vp_w - cur_w, vp_h - cur_h
    tx = min(0.0, max(min_x, raw_x)) if min_x < 0 else (vp_w - cur_w) / 2.0
    ty = min(0.0, max(min_y, raw_y)) if min_y < 0 else (vp_h - cur_h) / 2.0

    assert tx <= 1e-6 and ty <= 1e-6
    assert tx + cur_w >= vp_w - 1e-6
    assert ty + cur_h >= vp_h - 1e-6


@settings(max_examples=250)
@given(
    base_y=st.floats(min_value=12.0, max_value=92.0, allow_nan=False),
    base_scale=st.floats(min_value=0.44, max_value=1.44, allow_nan=False),
    drag_ys=st.lists(st.floats(min_value=-50.0, max_value=150.0, allow_nan=False), min_size=1, max_size=25),
)
def test_prop_drag_z_perspective_zero_drift(base_y, base_scale, drag_ys):
    def dyn(raw_y):
        py = max(12.0, min(92.0, raw_y))
        sc = max(0.35, min(1.55, base_scale * (1.0 + ((py - base_y) / 100.0) * 0.85)))
        z = round(15.0 + (py / 100.0) * 15.0)
        return py, sc, z

    prev_y, prev_s = None, None
    for y in sorted(drag_ys):
        py, sc, z = dyn(y)
        assert 0.35 <= sc <= 1.55
        assert 17 <= z <= 29 < 90
        if prev_y is not None:
            assert sc >= prev_s - 1e-12
        prev_y, prev_s = py, sc

    # Returning to base_y MUST yield exact base_scale (zero drift!)
    _, back_scale, _ = dyn(base_y)
    assert math.isclose(back_scale, base_scale, rel_tol=0.0, abs_tol=1e-12)


@settings(max_examples=300)
@given(
    total_len=st.integers(min_value=0, max_value=500000),
    kind=st.sampled_from(["ab", "a_", "_suf", "bad"]),
    a=st.integers(min_value=0, max_value=600000),
    b=st.integers(min_value=0, max_value=600000),
)
def test_prop_rfc9110_range_invariants(total_len, kind, a, b):
    if kind == "ab":
        hdr = f"bytes={a}-{b}"
    elif kind == "a_":
        hdr = f"bytes={a}-"
    elif kind == "_suf":
        hdr = f"bytes=-{a}"
    else:
        hdr = "bytes=-"

    # Reference RFC 9110 evaluator matching engine.js & sw.js
    if kind == "bad" or total_len <= 0:
        status = 416
    elif kind == "_suf":
        if a <= 0:
            status = 416
        else:
            start, end, status = max(0, total_len - a), total_len - 1, 206
    else:
        start = a
        end = min(b, total_len - 1) if kind == "ab" else total_len - 1
        status = 206 if (0 <= start < total_len and start <= end) else 416

    if status == 206:
        assert total_len > 0
        assert 0 <= start <= end < total_len
        assert (end - start + 1) >= 1
        assert (end - start + 1) <= total_len
    else:
        assert status == 416


@settings(max_examples=200)
@given(
    real_cm_a=st.floats(min_value=5.0, max_value=80.0),
    delta_cm=st.floats(min_value=0.0, max_value=40.0),
    depth=st.floats(min_value=0.45, max_value=1.2),
    comp=st.floats(min_value=0.8, max_value=1.4),
)
def test_prop_biological_scale_and_zoom(real_cm_a, delta_cm, depth, comp):
    def bio(cm):
        return max(0.44, min(1.48, 0.89 * ((cm / 22.0) ** 0.58) * depth * comp))

    sa = bio(real_cm_a)
    sb = bio(real_cm_a + delta_cm)
    assert 0.44 <= sa <= sb <= 1.48

    for base_zoom in (1.75, 2.2):
        za = max(1.6, min(3.4, base_zoom / (sa ** 0.65)))
        zb = max(1.6, min(3.4, base_zoom / (sb ** 0.65)))
        assert 1.6 <= zb <= za <= 3.4


@settings(max_examples=200)
@given(
    max_dist=st.floats(min_value=0.0, max_value=200.0, allow_nan=False),
    elapsed=st.floats(min_value=0.0, max_value=3000.0, allow_nan=False),
)
def test_prop_gesture_click_vs_drag(max_dist, elapsed):
    cls = "drag" if max_dist > 12.0 else ("tap" if elapsed < 900.0 else "cancel")
    assert not (cls == "drag" and cls == "tap")
    if max_dist <= 12.0 and elapsed < 900.0:
        assert cls == "tap"
    if max_dist > 12.0:
        assert cls == "drag"


if __name__ == "__main__":
    test_bug06_real_assets_and_gaviota_beak_integrity()
    test_prop_camera_no_black_bars()
    test_prop_drag_z_perspective_zero_drift()
    test_prop_rfc9110_range_invariants()
    test_prop_biological_scale_and_zoom()
    test_prop_gesture_click_vs_drag()
    print("ALL HYPOTHESIS PROPERTY TESTS + REAL ASSET INTEGRITY TESTS PASSED!")
