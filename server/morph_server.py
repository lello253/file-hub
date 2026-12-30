#!/usr/bin/env python3
"""
MORPH Companion Server for Debian / Linux LAN Mini-PC.

Exposes a clean, lightweight HTTP API matching File Hub Android's remote converter contract:
  - GET  /api/health   -> tool availability (yt-dlp, ffmpeg, libreoffice, 7z, pillow-heif, pymupdf)
  - POST /api/link     -> yt-dlp + ffmpeg download & conversion from web URLs
  - POST /api/convert  -> ffmpeg / libreoffice / PyMuPDF / Pillow-HEIF / 7z file conversion

Zero persistent state: all temporary files are cleaned up automatically after streaming the response.
"""

import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import List, Optional

from fastapi import BackgroundTasks, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

API_KEY = os.environ.get("MORPH_API_KEY", "").strip()
PORT = int(os.environ.get("MORPH_PORT", "8787"))

app = FastAPI(title="MORPH Companion Server for File Hub", version="1.0.0")


def verify_api_key(x_api_key: Optional[str]):
    if API_KEY and (x_api_key or "").strip() != API_KEY:
        raise HTTPException(status_code=401, detail="API Key non valida o mancante.")


def which_any(*names: str) -> Optional[str]:
    for n in names:
        found = shutil.which(n)
        if found:
            return found
    return None


def detect_capabilities() -> List[str]:
    caps: List[str] = []
    if which_any("yt-dlp"):
        caps.append("yt-dlp")
    if which_any("ffmpeg"):
        caps.append("ffmpeg")
    if which_any("soffice", "libreoffice"):
        caps.append("libreoffice")
    if which_any("7z", "7zz"):
        caps.append("7z")
    try:
        import PIL  # noqa: F401
        import pillow_heif  # noqa: F401

        caps.append("pillow-heif")
    except Exception:
        pass
    try:
        import pymupdf  # noqa: F401

        caps.append("pymupdf")
    except Exception:
        pass
    return caps


def cleanup_dir(path: Path):
    shutil.rmtree(path, ignore_errors=True)


def run_cmd(args: List[str], timeout: int = 900) -> subprocess.CompletedProcess:
    proc = subprocess.run(
        args,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=timeout,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "Comando fallito").strip()
        raise HTTPException(status_code=500, detail=err[-600:])
    return proc


class LinkPayload(BaseModel):
    url: str
    preset: str = "mp4"
    quality: str = "balanced"
    resolution: Optional[int] = 1080
    start_time: Optional[str] = None
    end_time: Optional[str] = None


@app.get("/api/health")
def health(x_api_key: Optional[str] = Header(default=None)):
    verify_api_key(x_api_key)
    return {
        "status": "ok",
        "version": "1.0.0",
        "capabilities": detect_capabilities(),
    }


@app.post("/api/link")
def convert_link(
    payload: LinkPayload,
    background_tasks: BackgroundTasks,
    x_api_key: Optional[str] = Header(default=None),
):
    verify_api_key(x_api_key)
    ytdlp = which_any("yt-dlp")
    if not ytdlp:
        raise HTTPException(status_code=503, detail="yt-dlp non installato sul server Debian.")

    work_dir = Path(tempfile.mkdtemp(prefix="morph_link_"))
    background_tasks.add_task(cleanup_dir, work_dir)

    out_tpl = str(work_dir / "%(title).90s.%(ext)s")
    args = [ytdlp, "--no-playlist", "--no-warnings", "-o", out_tpl]

    start_clean = (payload.start_time or "").strip()
    end_clean = (payload.end_time or "").strip()
    if (start_clean or end_clean) and payload.preset not in ("thumbnail", "subtitles"):
        s = start_clean or "00:00"
        e = end_clean or "inf"
        args += ["--download-sections", f"*{s}-{e}", "--force-keyframes-at-cuts"]

    preset = payload.preset.lower()
    res = payload.resolution or 1080
    if preset == "mp4_compat":
        fmt = f"bestvideo[vcodec^=avc1][height<={res}]+bestaudio[ext=m4a]/bestvideo[height<={res}]+bestaudio/best[height<={res}]/best"
        args += ["-f", fmt, "--merge-output-format", "mp4", "--recode-video", "mp4"]
    elif preset in ("mp3", "wav", "flac"):
        args += ["-x", "--audio-format", preset, "--audio-quality", "0", "--embed-metadata"]
    elif preset == "thumbnail":
        args += ["--skip-download", "--write-thumbnail", "--convert-thumbnails", "png"]
    elif preset == "subtitles":
        args += ["--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", "it,en", "--convert-subs", "srt"]
    else:
        fmt = f"bestvideo[height<={res}]+bestaudio/best[height<={res}]/best"
        args += ["-f", fmt, "--merge-output-format", "mp4"]

    args.append(payload.url)
    run_cmd(args)

    produced = sorted(
        [p for p in work_dir.iterdir() if p.is_file() and not p.name.endswith(".part")],
        key=lambda p: p.stat().st_size,
        reverse=True,
    )
    if not produced:
        raise HTTPException(status_code=500, detail="Nessun file prodotto da yt-dlp.")

    out_file = produced[0]
    return FileResponse(
        path=str(out_file),
        filename=out_file.name,
        media_type="application/octet-stream",
    )


@app.post("/api/convert")
async def convert_file(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    action: str = Form(...),
    target_format: str = Form(...),
    quality: str = Form("balanced"),
    options_json: str = Form("{}"),
    x_api_key: Optional[str] = Header(default=None),
):
    verify_api_key(x_api_key)

    work_dir = Path(tempfile.mkdtemp(prefix="morph_conv_"))
    background_tasks.add_task(cleanup_dir, work_dir)

    orig_name = Path(file.filename or "input.bin").name
    src_path = work_dir / orig_name
    with open(src_path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    try:
        opts = json.loads(options_json or "{}")
    except Exception:
        opts = {}

    stem = src_path.stem
    fmt = target_format.strip().lower().lstrip(".")
    act = action.strip().lower()

    # 1. Office -> PDF (LibreOffice headless)
    if act == "remote_office_pdf":
        soffice = which_any("soffice", "libreoffice")
        if not soffice:
            raise HTTPException(status_code=503, detail="LibreOffice (soffice) non installato sul server.")
        out_dir = work_dir / "lo_out"
        out_dir.mkdir()
        run_cmd([soffice, "--headless", "--convert-to", "pdf", "--outdir", str(out_dir), str(src_path)])
        pdfs = list(out_dir.glob("*.pdf"))
        if not pdfs:
            raise HTTPException(status_code=500, detail="LibreOffice non ha generato alcun PDF.")
        return FileResponse(str(pdfs[0]), filename=f"{stem}.pdf", media_type="application/pdf")

    # 2. Markdown -> PDF (PyMuPDF + markdown)
    if act == "remote_md_pdf":
        try:
            import markdown as md_lib
            import pymupdf as fitz
        except ImportError:
            raise HTTPException(status_code=503, detail="Installa pymupdf e markdown sul server Debian.")
        raw_md = src_path.read_text(encoding="utf-8", errors="replace")
        body_html = md_lib.markdown(raw_md, extensions=["fenced_code", "tables", "sane_lists", "nl2br"])
        out_pdf = work_dir / f"{stem}.pdf"
        mediabox = fitz.paper_rect("a4")
        where = mediabox + (48, 52, -48, -52)
        story = fitz.Story(html=f"<html><body>{body_html}</body></html>")
        writer = fitz.DocumentWriter(str(out_pdf))
        more = 1
        while more:
            dev = writer.begin_page(mediabox)
            more, _ = story.place(where)
            story.draw(dev)
            writer.end_page()
        writer.close()
        return FileResponse(str(out_pdf), filename=out_pdf.name, media_type="application/pdf")

    # 3. HEIC / AVIF -> JPG / PNG / WebP (Pillow + pillow-heif)
    if act.startswith("remote_convert"):
        try:
            from PIL import Image, ImageOps
            import pillow_heif

            pillow_heif.register_heif_opener()
            try:
                pillow_heif.register_avif_opener()
            except Exception:
                pass
        except ImportError:
            raise HTTPException(status_code=503, detail="Installa Pillow e pillow-heif sul server Debian.")

        q_val = 95 if quality == "lossless" else (68 if quality == "compact" else 85)
        out_ext = fmt if fmt in ("jpg", "png", "webp") else "jpg"
        out_path = work_dir / f"{stem}_converted.{out_ext}"
        with Image.open(src_path) as im:
            im = ImageOps.exif_transpose(im)
            if out_ext == "jpg":
                im = im.convert("RGB")
                im.save(out_path, format="JPEG", quality=q_val, optimize=True)
            elif out_ext == "webp":
                im.save(out_path, format="WEBP", quality=q_val, method=5)
            else:
                im.save(out_path, format="PNG", optimize=True)
        return FileResponse(str(out_path), filename=out_path.name, media_type="application/octet-stream")

    # 4. PDF compress / PDF -> PNG pages zip (PyMuPDF)
    if act in ("remote_pdf_compress", "remote_pdf_images"):
        try:
            import io
            import pymupdf as fitz
            from PIL import Image
        except ImportError:
            raise HTTPException(status_code=503, detail="Installa pymupdf e Pillow sul server Debian.")

        if act == "remote_pdf_compress":
            out_pdf = work_dir / f"{stem}_compressed.pdf"
            jpeg_q = 82 if quality == "lossless" else (48 if quality == "compact" else 70)
            max_dim = 2000 if quality == "lossless" else (1150 if quality == "compact" else 1600)
            with fitz.open(src_path) as doc:
                seen = set()
                for page in doc:
                    for info in page.get_images(full=True):
                        xref = info[0]
                        if xref in seen:
                            continue
                        seen.add(xref)
                        try:
                            raw = doc.extract_image(xref).get("image")
                            if not raw or len(raw) < 20_000:
                                continue
                            with Image.open(io.BytesIO(raw)) as pil_im:
                                if pil_im.mode not in ("RGB", "L"):
                                    pil_im = pil_im.convert("RGB")
                                w, h = pil_im.size
                                if max(w, h) > max_dim:
                                    s = max_dim / max(w, h)
                                    pil_im = pil_im.resize((max(1, int(w * s)), max(1, int(h * s))), Image.Resampling.LANCZOS)
                                buf = io.BytesIO()
                                pil_im.save(buf, format="JPEG", quality=jpeg_q, optimize=True)
                                if len(buf.getvalue()) < len(raw) * 0.92:
                                    page.replace_image(xref, stream=buf.getvalue())
                        except Exception:
                            continue
                doc.save(out_pdf, garbage=4, deflate=True, clean=True)
            return FileResponse(str(out_pdf), filename=out_pdf.name, media_type="application/pdf")

        # remote_pdf_images -> zip of PNG pages
        out_zip = work_dir / f"{stem}_pages.zip"
        dpi = 220 if quality == "lossless" else (120 if quality == "compact" else 150)
        mat = fitz.Matrix(dpi / 72.0, dpi / 72.0)
        with fitz.open(src_path) as doc, zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:
            for idx, page in enumerate(doc):
                pix = page.get_pixmap(matrix=mat, alpha=False)
                zf.writestr(f"{stem}_p{idx + 1}.png", pix.tobytes("png"))
        return FileResponse(str(out_zip), filename=out_zip.name, media_type="application/zip")

    # 5. RAR / 7Z -> ZIP (7z CLI)
    if act == "remote_archive_zip":
        sevenz = which_any("7z", "7zz")
        if not sevenz:
            raise HTTPException(status_code=503, detail="7z (p7zip-full) non installato sul server Debian.")
        stage = work_dir / "extracted"
        stage.mkdir()
        run_cmd([sevenz, "x", "-y", str(src_path), f"-o{stage}"])
        out_zip = work_dir / f"{stem}.zip"
        with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:
            for item in stage.rglob("*"):
                if item.is_file():
                    zf.write(item, item.relative_to(stage))
        return FileResponse(str(out_zip), filename=out_zip.name, media_type="application/zip")

    # 6. Video & Audio (FFmpeg)
    ffmpeg = which_any("ffmpeg")
    if not ffmpeg:
        raise HTTPException(status_code=503, detail="FFmpeg non installato sul server Debian.")

    crf = "19" if quality == "lossless" else ("28" if quality == "compact" else "23")
    bitrate = "320k" if quality == "lossless" else ("128k" if quality == "compact" else "192k")

    if act == "remote_gif":
        out_path = work_dir / f"{stem}.gif"
        vf = "fps=15,scale=540:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3"
        run_cmd([ffmpeg, "-hide_banner", "-y", "-i", str(src_path), "-vf", vf, "-loop", "0", str(out_path)])
    elif act in ("remote_extract_mp3", "remote_mp3"):
        out_path = work_dir / f"{stem}.mp3"
        run_cmd([ffmpeg, "-hide_banner", "-y", "-i", str(src_path), "-vn", "-c:a", "libmp3lame", "-b:a", bitrate, str(out_path)])
    elif act == "remote_wav":
        out_path = work_dir / f"{stem}.wav"
        run_cmd([ffmpeg, "-hide_banner", "-y", "-i", str(src_path), "-vn", "-c:a", "pcm_s16le", str(out_path)])
    elif act == "remote_flac":
        out_path = work_dir / f"{stem}.flac"
        run_cmd([ffmpeg, "-hide_banner", "-y", "-i", str(src_path), "-vn", "-c:a", "flac", str(out_path)])
    elif act == "remote_m4a":
        out_path = work_dir / f"{stem}.m4a"
        run_cmd([ffmpeg, "-hide_banner", "-y", "-i", str(src_path), "-vn", "-c:a", "aac", "-b:a", bitrate, str(out_path)])
    elif act == "remote_ogg":
        out_path = work_dir / f"{stem}.ogg"
        run_cmd([ffmpeg, "-hide_banner", "-y", "-i", str(src_path), "-vn", "-c:a", "libvorbis", "-b:a", bitrate, str(out_path)])
    elif act == "remote_webm":
        out_path = work_dir / f"{stem}.webm"
        vp9_crf = "26" if quality == "lossless" else ("36" if quality == "compact" else "31")
        run_cmd([ffmpeg, "-hide_banner", "-y", "-i", str(src_path), "-c:v", "libvpx-vp9", "-crf", vp9_crf, "-b:v", "0", "-cpu-used", "3", "-c:a", "libopus", "-b:a", "128k", str(out_path)])
    elif act in ("remote_mp4", "remote_mkv"):
        ext = "mkv" if act == "remote_mkv" else "mp4"
        out_path = work_dir / f"{stem}.{ext}"
        cmd = [ffmpeg, "-hide_banner", "-y", "-i", str(src_path), "-c:v", "libx264", "-preset", "medium", "-crf", crf, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k"]
        if ext == "mp4":
            cmd += ["-movflags", "+faststart"]
        cmd.append(str(out_path))
        run_cmd(cmd)
    else:
        raise HTTPException(status_code=400, detail=f"Azione remota non supportata: {action}")

    return FileResponse(str(out_path), filename=out_path.name, media_type="application/octet-stream")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=PORT)
