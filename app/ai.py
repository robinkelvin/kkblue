"""AI channels: the user connects an AI of their own, and the app passes text to it.

Three kinds of channel:
  key    an API key from the provider. Gemini, Groq and OpenRouter have free tiers.
  local  a model running on this computer: Ollama or LM Studio. Free, and nothing leaves the computer.
  cli    the user's own subscription, through the provider's program that they are signed in to:
         Claude Code (Claude Pro or Max), Gemini CLI (a Google account), Codex (ChatGPT).
         The app never sees that sign-in; it only starts the program with the question.

Only text that the app puts together is ever sent: news and the economic calendar, never the
journal, plans or account size. Keys stay in ai.json in the data folder, readable only by this
user. They are never sent back to the page, written to the log or shown in an error.
"""

import glob
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import netssl
import paths

PATH = os.path.join(paths.DATA_DIR, "ai.json")
WORK_DIR = os.path.join(paths.DATA_DIR, "ai-work")           # the programs run here: an empty folder, so they read none of the user's files
TIMEOUT = 180
_lock = threading.Lock()

# kind, how to talk to it, address, where to get a key, words a good default model has in its name
CHANNELS = {
    "gemini":     {"kind": "key", "free": True, "api": "openai", "base": "https://generativelanguage.googleapis.com/v1beta/openai",
                   "keys": "https://aistudio.google.com/apikey", "prefer": ["flash"]},
    "groq":       {"kind": "key", "free": True, "api": "openai", "base": "https://api.groq.com/openai/v1",
                   "keys": "https://console.groq.com/keys", "prefer": ["gpt-oss-120b", "llama-3.3-70b", "70b"]},
    "openrouter": {"kind": "key", "free": True, "api": "openai", "base": "https://openrouter.ai/api/v1",
                   "keys": "https://openrouter.ai/settings/keys", "prefer": [":free"]},
    "claude_cli": {"kind": "cli", "program": "claude", "get": "https://claude.com/product/claude-code"},
    "gemini_cli": {"kind": "cli", "program": "gemini", "get": "https://github.com/google-gemini/gemini-cli"},
    "codex_cli":  {"kind": "cli", "program": "codex", "get": "https://github.com/openai/codex"},
    "ollama":     {"kind": "local", "api": "openai", "base": "http://127.0.0.1:11434/v1", "get": "https://ollama.com/download"},
    "lmstudio":   {"kind": "local", "api": "openai", "base": "http://127.0.0.1:1234/v1", "get": "https://lmstudio.ai"},
    "deepseek":   {"kind": "key", "api": "openai", "base": "https://api.deepseek.com/v1",
                   "keys": "https://platform.deepseek.com/api_keys", "prefer": ["deepseek-chat"]},
    "openai":     {"kind": "key", "api": "openai", "base": "https://api.openai.com/v1",
                   "keys": "https://platform.openai.com/api-keys", "prefer": ["mini"]},
    "anthropic":  {"kind": "key", "api": "anthropic", "base": "https://api.anthropic.com/v1",
                   "keys": "https://platform.claude.com/settings/keys", "prefer": ["claude-opus-5-6", "opus"]},
    "custom":     {"kind": "key", "api": "openai", "base": "", "own_base": True},      # anything that speaks the OpenAI format
}
MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}")
KEY = re.compile(r"[\x21-\x7e]{8,400}")
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}


class Problem(Exception):
    """Something the user can fix: a wrong key, a program that is missing, no internet. The text is shown as it is."""


# ---------------------------------------------------------------- what is stored

def _load():
    s = paths.read_json(PATH, {}, keep=True)
    return {"active": s.get("active") if s.get("active") in CHANNELS else None,
            "channels": {k: v for k, v in (s.get("channels") or {}).items() if k in CHANNELS and isinstance(v, dict)}}


def _store(s):
    paths.write_json(PATH, s, private=True)


def _hint(key):
    return "…" + key[-4:] if key else ""


def view():
    """Everything the page may know: which channels are set up, never a key."""
    s = _load()
    out = []
    for name, c in CHANNELS.items():
        mine = s["channels"].get(name, {})
        row = {"id": name, "kind": c["kind"], "free": c.get("free", False), "link": c.get("keys") or c.get("get"),
               "model": mine.get("model", ""), "base": mine.get("base") or c.get("base", ""), "own_base": c.get("own_base", False) or c["kind"] == "local"}
        if c["kind"] == "key":
            row.update(has_key=bool(mine.get("key")), hint=_hint(mine.get("key")))
        if c["kind"] == "cli":
            row["found"] = bool(program(c["program"]))
        row.update(ready=ready(name, mine), saved=bool(mine))
        out.append(row)
    return {"active": s["active"], "channels": out}


def ready(name, mine):
    c = CHANNELS[name]
    if c["kind"] == "key":
        return bool(mine.get("key")) and bool(mine.get("base") or c["base"])
    if c["kind"] == "cli":
        return bool(program(c["program"]))
    return bool(mine)                                       # a local model: once the user has saved it


def _base(name, value):
    """Where a channel is reached. A key only ever goes out encrypted, unless it stays on this computer."""
    url = urllib.parse.urlsplit(value.strip().rstrip("/"))
    if url.scheme not in ("http", "https") or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError("bad address")
    if url.scheme == "http" and url.hostname not in LOCAL_HOSTS:
        raise ValueError("an address on the internet must start with https://")
    return url.geturl()


def change(body):
    """save (key, model, address) | use | forget"""
    name, act = body.get("channel"), body.get("action")
    if name not in CHANNELS:
        raise ValueError("unknown channel")
    c = CHANNELS[name]
    with _lock:
        s = _load()
        mine = s["channels"].get(name, {})
        if act == "save":
            s["channels"][name] = mine
            if body.get("key"):
                if c["kind"] != "key" or not KEY.fullmatch(body["key"].strip()):
                    raise ValueError("bad key")
                mine["key"] = body["key"].strip()
            if "model" in body:
                m = str(body["model"]).strip()
                if m and not MODEL.fullmatch(m):
                    raise ValueError("bad model name")
                mine["model"] = m
            if body.get("base") is not None and (c.get("own_base") or c["kind"] == "local"):
                mine["base"] = _base(name, str(body["base"])) if str(body["base"]).strip() else ""
        elif act == "use":
            if not ready(name, mine):
                raise ValueError("set this channel up first")
            s["active"] = name
        elif act == "forget":
            s["channels"].pop(name, None)
            if s["active"] == name:
                s["active"] = None
        else:
            raise ValueError("unknown action")
        _store(s)
    return view()


# ---------------------------------------------------------------- talking to it

def ask(text, system="", channel=None):
    """The answer of the channel in use (or the one named) to text, as a string."""
    s = _load()
    name = channel or s["active"]
    if name not in CHANNELS:
        raise Problem("no AI is connected")
    c, mine = CHANNELS[name], s["channels"].get(name, {})
    if not ready(name, mine):
        raise Problem("this channel is not set up")
    if c["kind"] == "cli":
        return _run(name, c, mine, text, system)
    key = mine.get("key", "")
    try:
        model = mine.get("model") or _pick(name, c, mine)
        if c["api"] == "anthropic":
            return _anthropic(c, key, model, text, system)
        return _openai(mine.get("base") or c["base"], key, model, text, system)
    except Problem as e:
        raise Problem(_clean(str(e), key)) from None


def test(name):
    """A short question, to show that the channel answers and how fast."""
    start = time.monotonic()
    try:
        reply = ask("Reply with the single word OK.", channel=name)
    except Problem as e:
        return {"ok": False, "error": str(e)}
    with _lock:
        s = _load()
        if s["active"] is None:                                 # the first channel that answers is the one in use
            s["active"] = name
            _store(s)
    return {"ok": True, "reply": reply.strip()[:200], "ms": round((time.monotonic() - start) * 1000)}


def models(name):
    """The models a channel offers, for the list on the page."""
    c, mine = CHANNELS.get(name), _load()["channels"].get(name, {})
    if not c:
        raise ValueError("unknown channel")
    if c["kind"] == "cli" or not ready(name, mine):
        return {"models": []}
    key = mine.get("key", "")
    try:
        return {"models": _list(c, mine, key)}
    except Problem as e:
        return {"models": [], "error": _clean(str(e), key)}


def _list(c, mine, key):
    base = mine.get("base") or c["base"]
    if c.get("api") == "anthropic":
        got = _http(base + "/models?limit=100", None, {"x-api-key": key, "anthropic-version": "2026-10-21"})
    else:
        got = _http(base + "/models", None, {"Authorization": "Bearer " + key} if key else {})
    ids = [m.get("id", "").removeprefix("models/") for m in got.get("data") or got.get("models") or [] if isinstance(m, dict)]
    return sorted({i for i in ids if MODEL.fullmatch(i)})


def _pick(name, c, mine):
    """No model chosen yet: the first that fits the channel's own preference, else the first there is."""
    have = _list(c, mine, mine.get("key", ""))
    for word in c.get("prefer", []):
        fit = [m for m in have if word in m and not re.search("embed|vision|tts|whisper|guard|image|audio|live", m)]
        if fit:
            return sorted(fit, key=len)[0]
    if not have:
        raise Problem("this channel offers no models")
    return have[0]


def _openai(base, key, model, text, system):
    body = {"model": model, "messages": ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": text}]}
    got = _http(base + "/chat/completions", body, {"Authorization": "Bearer " + key} if key else {})
    try:
        return got["choices"][0]["message"]["content"] or ""
    except (KeyError, IndexError, TypeError):
        raise Problem("the answer had no text") from None


def _anthropic(c, key, model, text, system):
    body = {"model": model, "max_tokens": 16000, "messages": [{"role": "user", "content": text}], "fallbacks": "default"}
    if system:
        body["system"] = system
    got = _http(c["base"] + "/messages", body, {"x-api-key": key, "anthropic-version": "2026-10-21",
                                                  "anthropic-beta": "server-side-fallback-2026-07-01"})
    if got.get("stop_reason") == "refusal":
        raise Problem("the model declined to answer")
    return "".join(b.get("text", "") for b in got.get("content") or [] if isinstance(b, dict) and b.get("type") == "text")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):                       # a redirect would carry the key to another address
        return None


def _http(url, body, headers):
    req = urllib.request.Request(url, json.dumps(body).encode() if body is not None else None,
                                 {**headers, "Content-Type": "application/json", "User-Agent": "KKBlue/" + paths.version()})
    opener = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=netssl.make_context()))
    try:
        with opener.open(req, timeout=TIMEOUT) as r:
            return json.loads(r.read(5_000_000))
    except urllib.error.HTTPError as e:
        try:
            with e:
                j = json.loads(e.read(100_000))
            detail = j.get("error") if isinstance(j, dict) else None
            detail = detail.get("message") if isinstance(detail, dict) else detail or (j[0].get("error", {}).get("message") if isinstance(j, list) and j else None)
        except (ValueError, AttributeError, TypeError):
            detail = None
        raise Problem(f"{e.code}: {detail or e.reason}"[:300]) from None
    except (urllib.error.URLError, OSError) as e:
        raise Problem("cannot reach " + (urllib.parse.urlsplit(url).hostname or "the channel") + f" ({getattr(e, 'reason', e)})"[:200]) from None
    except ValueError:
        raise Problem("the answer was not JSON") from None


def _clean(text, key):
    return text.replace(key, "…") if key else text


# ---------------------------------------------------------------- the user's own programs

def _search_path():
    """A packaged app starts with a short PATH, without the folders that npm and Homebrew install into."""
    home, extra = os.path.expanduser("~"), []
    if sys.platform == "win32":
        for env in ("APPDATA", "LOCALAPPDATA", "ProgramFiles"):
            if os.environ.get(env):
                extra += [os.path.join(os.environ[env], "npm"), os.path.join(os.environ[env], "nodejs")]
        extra += [os.path.join(home, ".local", "bin")]
    else:
        extra += [os.path.join(home, d) for d in (".npm-global/bin", ".local/bin", ".claude/local", ".bun/bin", ".volta/bin", ".cargo/bin")]
        extra += ["/opt/homebrew/bin", "/usr/local/bin"] + sorted(glob.glob(os.path.join(home, ".nvm/versions/node/*/bin")), reverse=True)
    return os.pathsep.join(dict.fromkeys([*os.environ.get("PATH", "").split(os.pathsep), *extra]))


def program(name):
    return shutil.which(name, path=_search_path())


def _run(name, c, mine, text, system):
    exe, model = program(c["program"]), mine.get("model", "")
    prompt = (system + "\n\n" + text) if system else text
    args = {
        "claude_cli": ["-p", "--output-format", "json", "--tools", "", "--strict-mcp-config", "--no-session-persistence"] + (["--model", model] if model else []),
        "gemini_cli": ["-p", " ", "-o", "json", "--approval-mode", "plan", "--skip-trust"] + (["-m", model] if model else []),
        "codex_cli":  ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--color", "never"] + (["-m", model] if model else []) + ["-"],
    }[name]
    os.makedirs(WORK_DIR, exist_ok=True)
    try:
        done = subprocess.run([exe, *args], input=prompt, capture_output=True, text=True, encoding="utf-8", errors="replace",
                              cwd=WORK_DIR, timeout=TIMEOUT, env={**os.environ, "PATH": _search_path(), "NO_COLOR": "1"},
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        raise Problem(f"{c['program']} did not answer within {TIMEOUT} seconds") from None
    except OSError as e:
        raise Problem(f"cannot start {c['program']}: {e.strerror or e}") from None
    out, err = done.stdout.strip(), " ".join(done.stderr.split())[-300:]
    if name == "codex_cli":
        if done.returncode or not out:
            raise Problem(err or f"codex stopped with code {done.returncode}")
        return out
    try:
        j = json.loads(out[out.find("{"):])
    except ValueError:
        raise Problem(err or out[-300:] or f"{c['program']} gave no answer") from None
    if name == "claude_cli":
        if j.get("is_error") or done.returncode:
            why = str(j.get("result") or err)[:300]
            raise Problem(_signin(name, why))
        return str(j.get("result") or "")
    if j.get("error") or done.returncode:
        e = j.get("error")
        why = str(e.get("message") if isinstance(e, dict) else e or err)[:300]
        raise Problem(_signin(name, why))
    return str(j.get("response") or "")


def _signin(name, text):
    """A sign-in that is missing or has run out becomes "signin:<channel>", which the page explains in the
    user's language with the command that fixes it. Anything else is passed on as it is."""
    if name in ("claude_cli", "gemini_cli") and re.search("auth|log ?in|sign|oauth|expired|credential|token", text, re.I):
        return "signin:" + name
    return text
