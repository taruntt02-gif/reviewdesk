#!/usr/bin/env python3
# ReviewDesk · by Tarun. See LICENSE.
"""Draw ReviewDesk notes onto their frames, so Claude can see what each note points at.

    python3 render_notes.py --desk <desk dir> --notes <notes.jsonl> [--whole <whole.jsonl>] --out <dir> [--all]

<notes.jsonl>: the `notes` collection as db_list returns it, one JSON object per line ({"id", "data", "version", ...}),
or plain note objects. Writes, into --out:
  <file id>__all.png      every open note of that file drawn on it (videos: one frame per note instead)
  note-<n>.png            the note's frame with its marks, the rest of the image dimmed a little
  note-<n>-zoom.png       a close-up around the marks
  notes.md                every note: number, file, timecode or position, words, references, version, image paths
Needs Pillow (python3 -m pip install pillow) and, for videos, ffmpeg.
"""
import argparse, json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit("render_notes: Pillow is missing. Install it with: python3 -m pip install pillow")

COLORS = {"red": (224, 54, 44), "blue": (31, 102, 224), "green": (19, 146, 90), "ink": (22, 24, 28)}
KINDS = {"pin": "Marker", "arrow": "Arrow", "box": "Box", "draw": "Drawing", "text": "Text"}


def ffmpeg():
    for p in ("/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg", "/usr/local/opt/ffmpeg-full/bin/ffmpeg"):
        if os.path.exists(p):
            return p
    return shutil.which("ffmpeg") or "ffmpeg"


def font(size):
    for f in ("/System/Library/Fonts/Supplemental/Arial Bold.ttf", "/System/Library/Fonts/Helvetica.ttc",
              "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "C:/Windows/Fonts/arialbd.ttf"):
        if os.path.exists(f):
            try:
                return ImageFont.truetype(f, size)
            except OSError:
                pass
    return ImageFont.load_default()


def read_jsonl(path):
    out = []
    if not path:
        return out
    text = Path(path).read_text(encoding="utf-8").strip()
    if text.startswith("["):
        rows = json.loads(text)
    else:
        rows = [json.loads(l) for l in text.splitlines() if l.strip().startswith("{")]
    for r in rows:
        d = r.get("data") if isinstance(r.get("data"), dict) else r
        d = dict(d)
        d.setdefault("id", r.get("id"))
        d["_version"] = r.get("version")
        out.append(d)
    return out


def tc(t, fps):
    if t is None:
        return None
    fr = round(t * fps)
    s = fr // fps
    return "%02d:%02d:%02d" % (s // 60, s % 60, fr % fps)


def bbox(marks, w, h, u=1):
    xs, ys = [], []
    for m in marks:
        k = m.get("k")
        if k in ("pin", "text"):
            xs += [m["x"]]; ys += [m["y"]]
            if k == "text":
                xs.append(m["x"] + 10 * u * len(m.get("s", ""))); ys.append(m["y"] - 20 * u)
        elif k == "arrow":
            xs += [m["x1"], m["x2"]]; ys += [m["y1"], m["y2"]]
        elif k == "box":
            xs += [m["x"], m["x"] + m["w"]]; ys += [m["y"], m["y"] + m["h"]]
        elif k == "draw":
            xs += [p[0] for p in m["p"]]; ys += [p[1] for p in m["p"]]
    if not xs:
        return None
    return max(0, min(xs)), max(0, min(ys)), min(w, max(xs)), min(h, max(ys))


def draw_note(img, note, u):
    """u: one screen pixel of the page, in image pixels (the page draws marks at a constant size on screen)."""
    d = ImageDraw.Draw(img)
    lw = max(3, round(4 * u))
    r_pin, r_badge = 14 * u, 12 * u
    f_pin, f_badge, f_txt = font(max(11, round(13 * u))), font(max(10, round(12 * u))), font(max(14, round(19 * u)))
    marks = note.get("marks") or []
    for m in marks:
        c = COLORS.get(m.get("c"), COLORS["red"])
        k = m.get("k")
        if k == "pin":
            d.rounded_rectangle([m["x"] - r_pin, m["y"] - r_pin, m["x"] + r_pin, m["y"] + r_pin], radius=4 * u, fill=c, outline="white", width=max(2, round(2.5 * u)))
            d.text((m["x"], m["y"]), str(note.get("n", "")), fill="white", font=f_pin, anchor="mm")
        elif k == "arrow":
            import math
            d.line([m["x1"], m["y1"], m["x2"], m["y2"]], fill=c, width=lw)
            a = math.atan2(m["y2"] - m["y1"], m["x2"] - m["x1"]); L = 16 * u
            pts = [(m["x2"] - L * math.cos(a - 0.5), m["y2"] - L * math.sin(a - 0.5)), (m["x2"], m["y2"]), (m["x2"] - L * math.cos(a + 0.5), m["y2"] - L * math.sin(a + 0.5))]
            d.line(pts, fill=c, width=lw, joint="curve")
        elif k == "box":
            x0, y0 = min(m["x"], m["x"] + m["w"]), min(m["y"], m["y"] + m["h"])
            d.rounded_rectangle([x0, y0, x0 + abs(m["w"]), y0 + abs(m["h"])], radius=4 * u, outline=c, width=lw)
        elif k == "draw":
            d.line([tuple(p) for p in m["p"]], fill=c, width=lw, joint="curve")
        elif k == "text":
            d.text((m["x"], m["y"]), m.get("s", ""), fill=c, font=f_txt, anchor="ls", stroke_width=max(2, round(3 * u)), stroke_fill="white")
    b = bbox(marks, *img.size, u)
    if b and not any(m.get("k") == "pin" for m in marks):
        x, y = b[2] + 4 * u, b[1] - 4 * u
        c = COLORS.get((marks[0] or {}).get("c"), COLORS["red"])
        d.rounded_rectangle([x - r_badge, y - r_badge, x + r_badge, y + r_badge], radius=3.5 * u, fill=c, outline="white", width=max(2, round(2 * u)))
        d.text((x, y), str(note.get("n", "")), fill="white", font=f_badge, anchor="mm")
    return b


def frame_of(file, t, cache):
    key = (file["id"], round(t or 0, 3))
    if key in cache:
        return cache[key].copy()
    src = file["_path"]
    if file["kind"] == "image":
        im = Image.open(src).convert("RGB")
    else:
        tmp = Path(tempfile.mkdtemp()) / "f.png"
        subprocess.run([ffmpeg(), "-v", "error", "-y", "-ss", "%.3f" % max(0, t or 0), "-i", str(src), "-frames:v", "1", str(tmp)], check=True)
        im = Image.open(tmp).convert("RGB")
    if im.size != (file["w"], file["h"]):
        im = im.resize((file["w"], file["h"]), Image.LANCZOS)
    cache[key] = im
    return im.copy()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--desk", required=True)
    ap.add_argument("--notes", required=True)
    ap.add_argument("--whole")
    ap.add_argument("--out", required=True)
    ap.add_argument("--all", action="store_true", help="include notes marked done")
    a = ap.parse_args()
    desk = Path(a.desk)
    state = json.loads((desk / "desk.json").read_text())
    files = {}
    for f in state["files"]:
        p = desk / f["src"] if f.get("src") else None
        if not p or not p.exists():
            p = Path(f.get("source", "")) if f.get("source") else None
        f["_path"] = p
        files[f["id"]] = f
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    notes = [n for n in read_jsonl(a.notes) if a.all or n.get("status") != "done"]
    notes.sort(key=lambda n: (n.get("file", ""), n.get("t") or 0, n.get("n", 0)))
    wholes = [w for w in read_jsonl(a.whole) if (w.get("text") or w.get("refs")) and (a.all or w.get("status") != "done")]
    cache = {}
    lines = ["# ReviewDesk notes: %s" % state.get("title", ""), ""]
    if wholes:
        lines += ["## Notes on whole files", ""]
        for w in wholes:
            f = files.get(w.get("file") or w.get("id"), {})
            lines.append("- **%s** (`whole/%s`, version %s, %s): %s%s" % (f.get("label", w.get("file")), w.get("file") or w.get("id"), w.get("_version"), w.get("status", "open"), (w.get("text") or "").strip() or "(no words)", refs_md(w.get("refs"))))
        lines.append("")
    by_file = {}
    for n in notes:
        by_file.setdefault(n.get("file"), []).append(n)
    for fid, group in by_file.items():
        f = files.get(fid)
        if not f or not f.get("_path") or not Path(f["_path"]).exists():
            lines += ["## %s" % fid, "", "(file not found locally: notes listed without pictures)", ""]
            for n in group:
                lines.append(note_md(n, f or {"kind": "image", "fps": 25}, None, None))
            continue
        lines += ["## %s%s (`%s`, %s)" % ((f.get("group") + " · ") if f.get("group") else "", f.get("label"), fid, f["kind"]), ""]
        u = max(f["w"], f["h"]) / 1280  # as the page shows it in a window about 1280 px wide
        if f["kind"] == "image":
            allim = frame_of(f, 0, cache)
            for n in group:
                draw_note(allim, n, u)
            allp = out / ("%s__all.png" % fid); allim.save(allp)
            lines += ["All open notes on it: `%s`" % allp, ""]
        for n in group:
            im = frame_of(f, n.get("t"), cache)
            dim = Image.blend(im, Image.new("RGB", im.size, (0, 0, 0)), 0.18) if n.get("marks") else im
            b = draw_note(dim, n, u)
            p = out / ("note-%s.png" % n.get("n")); dim.save(p)
            zp = None
            if b:
                pad = max(80, (b[2] - b[0] + b[3] - b[1]) * 0.35)
                box = (int(max(0, b[0] - pad)), int(max(0, b[1] - pad)), int(min(f["w"], b[2] + pad)), int(min(f["h"], b[3] + pad)))
                z = dim.crop(box)
                if z.width < 900:
                    k = 900 / z.width; z = z.resize((900, int(z.height * k)), Image.LANCZOS)
                zp = out / ("note-%s-zoom.png" % n.get("n")); z.save(zp)
            lines.append(note_md(n, f, p, zp))
        lines.append("")
    (out / "notes.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("%d open note(s), %d whole-file note(s) -> %s" % (len(notes), len(wholes), out / "notes.md"))


def refs_md(refs):
    if not refs:
        return ""
    return " · references: " + ", ".join("%s `%s` (%s)" % (r.get("kind"), r.get("id"), r.get("name", "")) for r in refs)


def note_md(n, f, p, zp):
    kinds = " + ".join(sorted({KINDS.get(m.get("k"), m.get("k")) for m in n.get("marks") or []}))
    if f.get("kind") == "video" and n.get("t") is not None:
        where = tc(n["t"], int(round(f.get("fps") or 25))) + (("–" + tc(n["t2"], int(round(f.get("fps") or 25)))) if n.get("t2") is not None else "") + " (%.3f s)" % n["t"]
    else:
        m = (n.get("marks") or [{}])[0]
        where = "x %s, y %s" % (round(m.get("x", m.get("x1", 0))), round(m.get("y", m.get("y1", 0)))) if n.get("marks") else "no marks"
    s = "- **#%s** `notes/%s` (version %s, %s) @ %s%s: %s%s" % (n.get("n"), n.get("id"), n.get("_version"), n.get("status", "open"), where, (" · " + kinds) if kinds else "", (n.get("text") or "").strip() or "(no words)", refs_md(n.get("refs")))
    if p:
        s += "\n  - picture: `%s`" % p + (" · close-up: `%s`" % zp if zp else "")
    return s


if __name__ == "__main__":
    main()
