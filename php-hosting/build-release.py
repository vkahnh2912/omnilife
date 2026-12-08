from hashlib import sha256
from pathlib import Path
import json
import os
import re
import secrets
import shutil
import subprocess

source = Path(__file__).resolve().parent
project = source.parent
release = Path(os.environ["LOCALAPPDATA"]) / "OmniLife" / "PhpHosting"
public = release / "public"
private = release / "omnilife-private"
public.mkdir(parents=True, exist_ok=True)
private.mkdir(parents=True, exist_ok=True)
origin = "https://omnilife.demoweb360.top"

web_files = (
    "index.html", "styles.css", "main.js", "game.js", "ai3dEngine.js", "audioManager.js",
    "glslArtEngine.js", "jarvisParticles.js", "postProcessing.js", "SpeechManager.js",
    "studyWorkspace.js", "studySignals.js", "studyVoice.js", "driverWorkspace.js", "driverSignals.js",
    "telegramPairing.js", "cameraFrames.js", "studyVision.js", "driverVision.js",
    "cameraVisionClient.js", "cameraVisionWorker.js", "handGestureVision.js",
)
bundled_scripts = tuple(name for name in web_files if name.endswith(".js"))
vision_module = "libs/mediapipe/vision_bundle.mjs"
release_hash = sha256((source / "site.htaccess").read_bytes())
release_hash.update(Path(__file__).read_bytes())
for name in (*web_files, vision_module):
    release_hash.update((project / name).read_bytes())
asset_version = release_hash.hexdigest()[:12]
script_references = "|".join(re.escape("./" + name) for name in (*bundled_scripts, vision_module))
script_reference = re.compile(r"""(['"])(""" + script_references + r""")\1""")

for name in web_files:
    if name not in bundled_scripts:
        shutil.copyfile(project / name, public / name)
        continue
    javascript = (project / name).read_text(encoding="utf-8")
    versioned = script_reference.sub(
        lambda match: f"{match[1]}{match[2]}?v={asset_version}{match[1]}",
        javascript,
    )
    (public / name).write_text(versioned, encoding="utf-8")
home = public / "index.html"
html = home.read_text(encoding="utf-8")
html = html.replace("http://127.0.0.1:8787/dashboard/", "/dashboard/")
html = html.replace('src="main.js"', f'src="main.js?v={asset_version}"')
home.write_text(html, encoding="utf-8")

asset_extensions = {".js", ".mjs", ".css", ".jpg", ".jpeg", ".png", ".webp", ".svg", ".ico", ".gif", ".wasm", ".task",
                    ".glb", ".gltf", ".bin", ".drc", ".mp3", ".wav", ".ogg", ".webm", ".json", ".txt", ".tflite"}
for folder in ("assets", "libs"):
    for file in (project / folder).rglob("*"):
        relative = file.relative_to(project)
        if not file.is_file() or file.is_symlink() or any(part.startswith(".") for part in relative.parts):
            continue
        if file.suffix.lower() not in asset_extensions:
            continue
        destination = public / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(file, destination)

backend = project / "mobile-backend"
for folder, files in {"admin": ("index.html", "admin.css", "admin.js"), "dashboard": ("index.html", "app.js", "styles.css")}.items():
    (public / folder).mkdir(exist_ok=True)
    for name in files:
        shutil.copyfile(backend / folder / name, public / folder / name)
shutil.copyfile(backend / "dashboard" / "privacy.html", private / "privacy.html")
shutil.copyfile(source / "entry.php", public / "omnilife.php")
shutil.copyfile(source / "site.htaccess", public / ".htaccess")
for name in ("common.php", "accounts.php", "owner.php", "monitoring.php", "fleet.php", "devices.php", "browser.php"):
    shutil.copyfile(source / name, private / name)

schema_files = [backend / name for name in ("schema.sql", "schema-v2.sql", "schema-v3.sql", "schema-v4.sql", "schema-v5.sql", "schema-v7.sql")]
schema_files.append(source / "schema-php.sql")
schema = "\n".join(path.read_text(encoding="utf-8") for path in schema_files)
(private / "schema.sql").write_text(schema, encoding="utf-8")

result = subprocess.run(
    ["node", "-e", "const {cameraGuide}=require('./mobile-backend/camera-guide.cjs');"
     "console.log(JSON.stringify(Object.fromEntries(['parent','manager','driver'].map(role=>[role,cameraGuide(role)]))));"],
    cwd=project, capture_output=True, check=True,
)
(private / "camera-guides.json").write_bytes(result.stdout)

owner_note = release / "Thong-tin-admin-OmniLife.txt"
config_path = private / "config.php"
if not owner_note.exists() and config_path.exists():
    raise RuntimeError("The admin handoff file is missing. Preserve the existing private configuration before rotating access.")
if not owner_note.exists():
    owner_password = secrets.token_urlsafe(24)
    owner_note.write_text(f"{origin}/admin\nTài khoản: admin\nMật khẩu: {owner_password}\n", encoding="utf-8")
if not config_path.exists():
    password = owner_note.read_text(encoding="utf-8").splitlines()[2].split(": ", 1)[1]
    hashed = subprocess.run(
        ["php", "-r", "echo password_hash(stream_get_contents(STDIN), PASSWORD_DEFAULT);"],
        input=password.encode(), capture_output=True, check=True,
    ).stdout.decode()
    settings = {"origin": origin, "support": "Vukhanh12345.com@gmail.com", "owner": {"username": "admin", "hash": hashed},
                "setting_key": secrets.token_hex(32)}
    payload = json.dumps(settings, separators=(",", ":"))
    config_path.write_text("<?php return json_decode('" + payload + "', true, flags: JSON_THROW_ON_ERROR);\n", encoding="utf-8")

private_names = ("common.php", "accounts.php", "owner.php", "monitoring.php", "fleet.php", "devices.php", "browser.php",
                 "privacy.html", "schema.sql", "camera-guides.json", "config.php")
public_names = sorted(str(path.relative_to(public).as_posix()) for path in public.rglob("*") if path.is_file())
manifest = {"public": public_names, "private": list(private_names)}
(release / "upload-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
print(f"{len(public_names)} public files, {len(private_names)} private files staged")
