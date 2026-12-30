# MORPH Companion Server (Debian / Mini-PC LAN)

Micro-server HTTP leggero da eseguire sul tuo mini-PC Debian sulla rete locale per estendere la tab **Converti** di **File Hub (Android)** con i tool desktop pesanti:

- **Link / URL** (`yt-dlp` + `ffmpeg`): YouTube, TikTok, Instagram, ecc. → MP4, MP3, WAV, FLAC, thumbnail, sottotitoli
- **Video & Audio** (`ffmpeg`): MP4, MKV, WebM, GIF, estrazione/conversione MP3, WAV, FLAC, M4A, OGG
- **Office → PDF** (`libreoffice --headless`): DOCX, DOC, PPTX, PPT, ODT, ODP
- **HEIC / AVIF** (`Pillow` + `pillow-heif`) → JPG, PNG, WebP
- **PDF avanzato** (`PyMuPDF`): compressione scansioni, esportazione pagine in PNG (ZIP), Markdown → PDF
- **Archivi RAR / 7Z** (`7z`) → ZIP pronto per Android

## 1. Installa i pacchetti di sistema su Debian

```bash
sudo apt update
sudo apt install -y python3-venv python3-pip ffmpeg libreoffice p7zip-full p7zip-rar
```

Per avere sempre l'ultima versione di `yt-dlp`:

```bash
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
sudo chmod a+rx /usr/local/bin/yt-dlp
```

## 2. Crea il virtualenv Python e avvia il server

```bash
cd server
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Avvio rapido (opzionale: imposta una chiave API condivisa)
# export MORPH_API_KEY="la-tua-chiave-segreta"
python morph_server.py
```

Il server ascolta su `http://0.0.0.0:8787` (personalizzabile con `MORPH_PORT`).

## 3. Collega File Hub sul tablet Android

1. Apri la tab **Converti** in **File Hub**.
2. Apri **Impostazioni Output & Server LAN** (icona ingranaggio in alto a destra).
3. Inserisci `http://<IP-DEBIAN>:8787` (es. `http://192.168.1.50:8787`) e l'eventuale API Key.
4. Tocca **Testa connessione** — vedrai subito l'elenco degli strumenti attivi sul Debian.
