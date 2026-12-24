"""Progress panel of the project: one page to see where the work stands.

Reads the project's own documents (tasks, spec, design, performance), the git
history and, unless --sin-red is given, the live site and the GitHub Actions
runs. It compares them and lists what does not add up. The result is a single
HTML file with everything inside, to open from the file browser.

Usage:
    python3 tools/panel/generar.py [--sin-red] [--salida data/panel/index.html]

Standard library only. Output goes to data/ (git-ignored): it holds a snapshot
of the moment it was built.
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import subprocess
import time
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
SITE = "https://mapa.maquetamadrid3d.workers.dev"
SPEC_DIR = ROOT / "docs" / "specs" / "002-v1-cercanias"
USER_AGENT = "maqueta-madrid-3d-panel/1.0"
LIMITS = {"requests": 100_000, "rows_read": 5_000_000, "rows_written": 100_000, "cpu_ms": 10}


# ---------------------------------------------------------------- documents


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8") if path.exists() else ""


def tasks() -> list[dict]:
    """Tasks of spec 002 with their state: hecha, siguiente or pendiente."""
    text = read(SPEC_DIR / "tasks.md")
    blocks = re.split(r"^## ", text, flags=re.M)[1:]
    result = []
    for block in blocks:
        head, _, body = block.partition("\n")
        match = re.match(r"(\d+)\.\s+(.*?)(?:\s+·\s+(.*))?$", head.strip())
        if not match:
            continue
        number, title, status = match.groups()
        paragraphs = [p.strip() for p in body.strip().split("\n\n") if p.strip()]
        fields = {}
        for line in body.splitlines():
            field = re.match(r"- \*\*(.+?):\*\*\s*(.*)", line)
            if field:
                fields[field.group(1)] = field.group(2)
        result.append({
            "n": int(number),
            "titulo": title,
            "nota": status or "",
            "hecha": bool(status and status.startswith("hecha")),
            "que": paragraphs[0] if paragraphs and not paragraphs[0].startswith("- ") else "",
            "rf": fields.get("RF", ""),
            "hecho_cuando": fields.get("Hecho cuando", ""),
            "diseno": fields.get("Decisiones de diseño", ""),
            "resultado": fields.get("Resultado (11/11/2026)") or fields.get("Resultado") or fields.get("Avance (11/11/2026)", ""),
        })
    following = next((t for t in result if not t["hecha"]), None)
    for task in result:
        task["estado"] = "hecha" if task["hecha"] else "siguiente" if task is following else "pendiente"
    return result


def design() -> dict:
    """Decisions taken (sections with 'elegida' or 'confirmado') and what is still open."""
    text = read(ROOT / "docs" / "design.md")
    decided = []
    for section in re.split(r"^## ", text, flags=re.M)[1:]:
        head, _, body = section.partition("\n")
        for line in body.splitlines():
            if re.search(r"elegid[ao] el|confirmado en|\(variante A2\)", line):
                name = re.search(r"\*\*(.+?)\*\*", line)
                what = name.group(1) if name else head.strip()
                quoted = re.search(r"«(.+?)»", line)
                if len(what) < 8 and quoted:  # a generic label such as "Estilo": use the option's own name
                    what = quoted.group(1)[0].upper() + quoted.group(1)[1:]
                decided.append({"tema": head.strip(), "que": what,
                                "texto": re.sub(r"\*\*|`", "", line.lstrip("- ")).strip()})
    open_part = text.split("## Pendiente de decidir", 1)[1].split("## ", 1)[0] if "## Pendiente de decidir" in text else ""
    pending = [re.sub(r"^- ", "", l).strip() for l in open_part.splitlines() if l.startswith("- ")]
    palette = []
    for name, pattern in [("mesa", r"mesa.{0,40}?`(#[0-9a-f]{6})`"), ("suelo", r"Suelo y agua:\*\* arena \(`(#[0-9a-f]{6})`"),
                          ("agua", r"agua gris azulada \(`(#[0-9a-f]{6})`"), ("parques", r"Parques:.*?`(#[0-9a-f]{6})`"),
                          ("piedra", r"piedra blanca\*\* \(`(#[0-9a-f]{6})`"), ("nombre", r"texto crema \(`(#[0-9a-f]{6})`"),
                          ("halo", r"halo sepia oscuro \(`(#[0-9a-f]{6})`"), ("vía", r"marrón oscuro \(`(#[0-9a-f]{6})`")]:
        found = re.search(pattern, text, flags=re.S | re.I)
        if found:
            palette.append({"nombre": name, "color": found.group(1)})
    tones = re.search(r"Tonos terracota y ocre\*\*.*?:\s*(.*?)\.\n", text, flags=re.S)
    if tones:
        palette += [{"nombre": "fachada", "color": c} for c in re.findall(r"`(#[0-9a-f]{6})`", tones.group(1))]
    return {"decididas": decided, "pendientes": pending, "paleta": palette}


def spec() -> dict:
    text = read(SPEC_DIR / "spec.md")
    return {
        "rf": len(re.findall(r"^- \*\*RF-\d+\.", text, flags=re.M)),
        "rnf": len(re.findall(r"^- \*\*RNF-\d+\.", text, flags=re.M)),
        "dudas": [re.sub(r"\[NECESITA ACLARACIÓN\]\s*", "", l).lstrip("- ").strip()
                  for l in text.splitlines() if "[NECESITA ACLARACIÓN]" in l],
        "version": (re.search(r"Estado:\s*(.*)", text) or [None, ""])[1],
    }


def performance() -> list[str]:
    text = read(ROOT / "docs" / "performance.md")
    part = text.split("## Spec 002", 1)[1] if "## Spec 002" in text else ""
    return [re.sub(r"\*\*", "", l[2:]) for l in part.splitlines() if l.startswith("- ") and ("Descargado" in l or "Tiempo" in l or "Veredicto" in l)]


def git(*args: str) -> str:
    return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True).stdout.strip()


def history() -> dict:
    days: dict[str, int] = {}
    for day in git("log", "--all", "--format=%ad", "--date=short").splitlines():
        days[day] = days.get(day, 0) + 1
    # The panel's own commits are not work on the project.
    last = git("log", "-1", "--format=%ad|%s", "--date=format:%Y-%m-%d %H:%M", "--", ".", ":!tools/panel").split("|", 1)
    ahead = git("rev-list", "--count", "origin/main..HEAD") if git("rev-parse", "--verify", "-q", "origin/main") else ""
    return {
        "por_dia": dict(sorted(days.items())),
        "commits": sum(days.values()),
        "ultimo": {"cuando": last[0], "que": last[1] if len(last) > 1 else ""},
        "rama": git("branch", "--show-current"),
        "sin_subir": int(ahead) if ahead.isdigit() else None,
        "cambios_sin_guardar": len([l for l in git("status", "--short").splitlines() if l.strip()]),
    }


# ---------------------------------------------------------------- live


def fetch(path: str) -> bytes:
    request = urllib.request.Request(SITE + path, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read()


def live() -> dict:
    out: dict = {"error": None}
    try:
        out["salud"] = json.loads(fetch("/api/health"))
        data = fetch("/api/snapshot")
        (size,) = struct.unpack(">I", data[:4])
        header = json.loads(data[4:4 + size])
        now = time.time()
        out["feeds"] = {f: (round(now - m["sourceTs"]) if m else None) for f, m in header["feeds"].items()}
        index = json.loads(fetch("/schedule/index.json"))
        out["horario"] = {"desde": index["days"][0]["date"], "hasta": index["days"][-1]["date"], "dias": len(index["days"])}
    except Exception as error:  # the panel still works without network
        out["error"] = str(error)
    out["acciones"] = actions()
    return out


def actions() -> dict:
    """GitHub Actions runs, with the problems of failed health checks and the latest usage."""
    try:
        raw = subprocess.run(["gh", "run", "list", "--limit", "300", "--json", "databaseId,workflowName,conclusion,createdAt"],
                             cwd=ROOT, capture_output=True, text=True, timeout=60).stdout
        runs = json.loads(raw or "[]")
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError):
        return {"disponible": False}
    summary: dict = {"disponible": True, "flujos": {}, "fallos": [], "uso": None}
    for run in runs:
        flow = summary["flujos"].setdefault(run["workflowName"], {"bien": 0, "mal": 0, "ultimo": None})
        flow["bien" if run["conclusion"] == "success" else "mal"] += 1
        flow["ultimo"] = flow["ultimo"] or {"dia": run["createdAt"][:10], "bien": run["conclusion"] == "success"}
    health = [r for r in runs if r["workflowName"] == "Health"]
    for run in [r for r in health if r["conclusion"] not in ("success", None, "")][:8]:
        log = subprocess.run(["gh", "run", "view", str(run["databaseId"]), "--log"], cwd=ROOT, capture_output=True, text=True).stdout
        problems = [l.split("PROBLEM: ", 1)[1] for l in log.splitlines() if "PROBLEM: " in l]
        summary["fallos"].append({"dia": run["createdAt"][:10], "problemas": problems})
    latest = next((r for r in health if r["conclusion"] == "success"), None)
    if latest:
        log = subprocess.run(["gh", "run", "view", str(latest["databaseId"]), "--log"], cwd=ROOT, capture_output=True, text=True).stdout
        usage = next((l for l in log.splitlines() if "Usage on" in l), "")
        numbers = re.search(r"Usage on (\S+) .*?: ([\d,]+) Worker requests, ([\d,]+) D1 rows read, ([\d,]+) D1 rows written, "
                            r"CPU per invocation: median ([\d.]+) ms, p99 ([\d.]+) ms", usage)
        if numbers:
            day, req, rd, wr, p50, p99 = numbers.groups()
            n = lambda s: int(s.replace(",", ""))  # noqa: E731
            summary["uso"] = {"dia": day, "requests": n(req), "rows_read": n(rd), "rows_written": n(wr),
                              "cpu_p50": float(p50), "cpu_p99": float(p99)}
    return summary


# ---------------------------------------------------------------- checks


def checks(data: dict) -> list[dict]:
    """What does not add up between documents, code and the running system."""
    found = []

    def add(level: str, title: str, text: str, how: str = "") -> None:
        found.append({"nivel": level, "titulo": title, "texto": text, "como": how})

    memory = read(ROOT / "MEMORY.md")
    if "Fase 0" in memory and any(t["hecha"] for t in data["tareas"]):
        add("doc", "MEMORY.md se quedó en la fase 0",
            "Dice que el proyecto está en el análisis de viabilidad y que lo siguiente es la spec 001, pero la spec 002 lleva "
            f"{sum(t['hecha'] for t in data['tareas'])} de {len(data['tareas'])} tareas hechas.",
            "Actualizar MEMORY.md al cerrar cada sesión de trabajo.")
    if "R2" in read(ROOT / "docs" / "viability.md") and "D1" not in read(ROOT / "docs" / "viability.md"):
        add("doc", "viability.md todavía habla de R2",
            "La arquitectura cambió a D1 (sin tarjeta, sin coste sorpresa). El plan dijo que se actualizaría al cerrar la spec 001.",
            "Una frase en viability.md que remita a la decisión D2 del plan.")
    flows = data["vivo"].get("acciones", {}).get("flujos", {})
    for task in data["tareas"]:
        if "salvo la primera ejecución" in task["nota"]:
            name = "Health" if "health" in task["nota"] else "Schedule"
            if flows.get(name, {}).get("bien"):
                add("doc", f"La tarea {task['n']} puede cerrarse del todo",
                    f"tasks.md dice «{task['nota']}», pero {name} ya lleva {flows[name]['bien']} ejecuciones correctas en GitHub.",
                    "Quitar el «salvo…» del título de la tarea.")
        if "pendiente de la revisión" in task["nota"]:
            add("doc", f"La tarea {task['n']} espera tu revisión",
                f"tasks.md dice «{task['nota']}». Si ya lo miraste (la C1 se aprobó el 11/11), se puede quitar.", "")
    captures = ROOT / "data" / "capture"
    strike = [p for p in captures.glob("*") if p.name in ("2026-11-12", "2026-11-13")] if captures.exists() else []
    fixtures = list((ROOT / "test" / "fixtures" / "renfe").glob("*1112*")) + list((ROOT / "test" / "fixtures" / "renfe").glob("*1113*"))
    if not strike and not fixtures:
        add("dato", "No se llegó a capturar la huelga",
            "La tarea 7 cuenta con instantáneas de un día de huelga para sus tests, y no hay captura del 12-13 de noviembre.",
            "Buscar otra huelga o fallo grande en el futuro, o construir el caso a mano en los tests.")
    for fail in data["vivo"].get("acciones", {}).get("fallos", []):
        own = [p for p in fail["problemas"] if "own failure" in p]
        if own and fail["dia"] != "2026-11-11":
            add("sistema", f"Fallos propios de la ingesta el {fail['dia']}",
                "; ".join(own) + ". Son intentos que no pudieron guardarse en D1 (Renfe respondió bien).",
                "Mirar en los registros de Cloudflare el error de D1 de esos días.")
    for doubt in data["spec"]["dudas"]:
        add("duda", "Duda abierta en la spec", doubt, "")
    if any("15,2 s" in l for l in data["rendimiento"]):
        add("medida", "Una carga de 15,2 s sin explicar", "En el Vivo Y28, una de las medidas de la primera carga tardó 15,2 s con los mismos bytes.",
            "Volver a medir con ?medir=1, que ahora separa red y dibujo (tarea 10).")
    history_ = data["historia"]
    if history_["sin_subir"]:
        add("git", "Commits sin subir", f"Hay {history_['sin_subir']} commits en tu portátil que no están en GitHub.", "Hacer push y avanzar main.")
    if history_["cambios_sin_guardar"]:
        add("git", "Cambios sin guardar", f"{history_['cambios_sin_guardar']} ficheros con cambios sin commit.", "")
    live_ = data["vivo"]
    if live_.get("error"):
        add("sistema", "No se pudo consultar la web", live_["error"], "Comprueba la conexión o genera con --sin-red.")
    for feed, age in (live_.get("feeds") or {}).items():
        if age is not None and age > 180:
            add("sistema", f"El feed de {feed} tiene {age // 60} min", "La ingesta debería traerlo cada 20 s (los avisos, cada minuto).", "")
    if live_.get("horario"):
        left = (date.fromisoformat(live_["horario"]["hasta"]) - date.today()).days
        if left < 7:
            add("sistema", "El horario se acaba pronto", f"Solo cubre hasta el {live_['horario']['hasta']}.", "Mirar la tarea Schedule en GitHub.")
    return found


# ---------------------------------------------------------------- main


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Genera el panel de progreso del proyecto.")
    parser.add_argument("--sin-red", action="store_true", help="no consulta la web ni GitHub")
    parser.add_argument("--salida", type=Path, default=ROOT / "data" / "panel" / "index.html")
    args = parser.parse_args(argv)

    data = {
        "generado": datetime.now(timezone.utc).astimezone().strftime("%d/%m/%Y %H:%M"),
        "hoy": date.today().isoformat(),
        "tareas": tasks(),
        "diseno": design(),
        "spec": spec(),
        "rendimiento": performance(),
        "historia": history(),
        "vivo": {"error": "sin red (--sin-red)"} if args.sin_red else live(),
        "glosario": json.loads(read(HERE / "glosario.json") or "[]"),
        "sistema": json.loads(read(HERE / "sistema.json") or "{}"),
        "limites": LIMITS,
    }
    data["avisos"] = checks(data)

    page = read(HERE / "plantilla.html").replace("/*DATOS*/null", json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))
    args.salida.parent.mkdir(parents=True, exist_ok=True)
    args.salida.write_text(page, encoding="utf-8")
    print(f"Panel generado: {args.salida} ({len(data['avisos'])} avisos)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
