"""The AI channels: what is sent, what is kept, and that a key goes nowhere it should not.
No test needs the internet or a real AI: a pretend provider runs on this computer, and the
programs of the subscriptions are small scripts that answer like the real ones."""
import http.server, json, os, socketserver, stat, sys, tempfile, textwrap, threading, unittest
from unittest import mock

from common import DATA, call
import ai, paths, server

KEY = "sk-test-0123456789abcdef"


class Provider(http.server.BaseHTTPRequestHandler):
    """Answers like an OpenAI-style or Anthropic service, and writes down what it was asked."""
    seen, reply = [], {}

    def _do(self):
        n = int(self.headers.get("Content-Length") or 0)
        Provider.seen.append({"path": self.path, "headers": dict(self.headers), "body": json.loads(self.rfile.read(n)) if n else None})
        code, body, extra = Provider.reply.get(self.path, (404, {"error": {"message": "no such page"}}, {}))
        data = json.dumps(body).encode()
        self.send_response(code)
        for k, v in {"Content-Type": "application/json", "Content-Length": str(len(data)), **extra}.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = _do

    def log_message(self, *a):
        pass


httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Provider)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{httpd.server_address[1]}/v1"
CHAT = {"choices": [{"message": {"content": "fine"}}]}


def fresh():
    if os.path.exists(ai.PATH):
        os.remove(ai.PATH)
    Provider.seen.clear()
    Provider.reply = {"/v1/models": (200, {"data": [{"id": "big-model"}, {"id": "small-model"}]}, {}), "/v1/chat/completions": (200, CHAT, {})}


class Keeping(unittest.TestCase):
    def setUp(self):
        fresh()

    def test_a_key_never_goes_back_to_the_page(self):
        ai.change({"action": "save", "channel": "gemini", "key": KEY})
        text = json.dumps(ai.view())
        self.assertNotIn(KEY, text)
        self.assertNotIn(KEY[:-4], text)
        row = next(c for c in ai.view()["channels"] if c["id"] == "gemini")
        self.assertEqual((row["has_key"], row["hint"], row["ready"]), (True, "…cdef", True))
        status, _, body = call("GET", "/api/ai")
        self.assertEqual(status, 200)
        self.assertNotIn(KEY[:-4].encode(), body)

    @unittest.skipIf(os.name == "nt", "Windows keeps the data folder per user instead")
    def test_only_this_user_can_read_the_keys(self):
        ai.change({"action": "save", "channel": "groq", "key": KEY})
        self.assertEqual(stat.S_IMODE(os.stat(ai.PATH).st_mode), 0o600)
        ai.change({"action": "save", "channel": "groq", "model": "x"})               # also after the file is written again
        self.assertEqual(stat.S_IMODE(os.stat(ai.PATH).st_mode), 0o600)

    def test_nonsense_is_refused(self):
        for body in ({"action": "save", "channel": "nobody", "key": KEY}, {"action": "save", "channel": "gemini", "key": "short"},
                     {"action": "save", "channel": "gemini", "key": "has a space in it"}, {"action": "save", "channel": "gemini", "key": KEY[:10] + "\n" + KEY[10:]},
                     {"action": "save", "channel": "gemini", "model": "a b"}, {"action": "save", "channel": "gemini", "model": "../../x"},
                     {"action": "save", "channel": "claude_cli", "key": KEY}, {"action": "use", "channel": "groq"}, {"action": "explode", "channel": "groq"}):
            with self.assertRaises(ValueError, msg=body):
                ai.change(body)
        self.assertFalse(os.path.exists(ai.PATH))

    def test_a_key_is_only_sent_encrypted_unless_it_stays_here(self):
        for bad in ("http://example.com/v1", "http://192.168.1.5/v1", "https://user:pw@example.com/v1", "ftp://example.com", "example.com/v1",
                    "https://example.com/v1?x=1", "javascript:alert(1)", "file:///etc/passwd"):
            with self.assertRaises(ValueError, msg=bad):
                ai.change({"action": "save", "channel": "custom", "base": bad})
        for good in ("https://api.example.com/v1/", "http://127.0.0.1:1234/v1", "http://localhost:11434/v1"):
            ai.change({"action": "save", "channel": "custom", "base": good})

    def test_only_a_channel_that_answered_is_put_in_use(self):
        ai.change({"action": "save", "channel": "custom", "base": "http://127.0.0.1:9/v1", "key": KEY})
        self.assertIsNone(ai.view()["active"])
        self.assertFalse(ai.test("custom")["ok"])
        self.assertIsNone(ai.view()["active"])
        ai.change({"action": "save", "channel": "custom", "base": BASE})
        self.assertTrue(ai.test("custom")["ok"])
        self.assertEqual(ai.view()["active"], "custom")
        ai.change({"action": "forget", "channel": "custom"})
        self.assertEqual(ai.view(), {**ai.view(), "active": None})
        self.assertFalse(any(c["saved"] for c in ai.view()["channels"]))

    def test_the_server_answers(self):
        self.assertEqual(call("POST", "/api/ai-test", {"channel": "nobody"})[0], 404)
        self.assertEqual(call("POST", "/api/ai-models", {"channel": "groq"})[2], b'{"models": []}')
        status, _, body = call("POST", "/api/ai", {"action": "save", "channel": "custom", "base": BASE, "key": KEY})
        self.assertEqual(status, 200)
        self.assertNotIn(KEY[:-4].encode(), body)
        status, _, body = call("POST", "/api/ai-test", {"channel": "custom"})
        self.assertEqual(json.loads(body)["reply"], "fine")


class Talking(unittest.TestCase):
    def setUp(self):
        fresh()

    def test_the_openai_format(self):
        ai.change({"action": "save", "channel": "custom", "base": BASE, "key": KEY, "model": "small-model"})
        self.assertEqual(ai.ask("What moved the yen?", system="Be brief.", channel="custom"), "fine")
        sent = Provider.seen[-1]
        self.assertEqual(sent["path"], "/v1/chat/completions")
        self.assertEqual(sent["headers"]["Authorization"], "Bearer " + KEY)
        self.assertEqual(sent["body"], {"model": "small-model", "messages": [{"role": "system", "content": "Be brief."}, {"role": "user", "content": "What moved the yen?"}]})

    def test_without_a_model_the_preferred_one_is_taken(self):
        Provider.reply["/v1/models"] = (200, {"data": [{"id": "x-embedding-flash"}, {"id": "gemini-pro"}, {"id": "gemini-flash-lite"}, {"id": "gemini-flash"}]}, {})
        with mock.patch.dict(ai.CHANNELS, gemini={**ai.CHANNELS["gemini"], "base": BASE}):
            ai.change({"action": "save", "channel": "gemini", "key": KEY})
            ai.ask("hi", channel="gemini")
            self.assertEqual(Provider.seen[-1]["body"]["model"], "gemini-flash")
            self.assertEqual(ai.models("gemini"), {"models": ["gemini-flash", "gemini-flash-lite", "gemini-pro", "x-embedding-flash"]})

    def test_the_anthropic_format(self):
        Provider.reply["/v1/messages"] = (200, {"content": [{"type": "thinking", "thinking": ""}, {"type": "text", "text": "two "}, {"type": "text", "text": "parts"}], "stop_reason": "end_turn"}, {})
        with mock.patch.dict(ai.CHANNELS, anthropic={**ai.CHANNELS["anthropic"], "base": BASE}):
            ai.change({"action": "save", "channel": "anthropic", "key": KEY, "model": "claude-opus-5-6"})
            self.assertEqual(ai.ask("hi", system="sys", channel="anthropic"), "two parts")
            sent = Provider.seen[-1]
            self.assertEqual((sent["headers"]["X-Api-Key"], sent["headers"]["Anthropic-Version"]), (KEY, "2026-10-21"))
            self.assertEqual(sent["body"]["system"], "sys")
            self.assertEqual(sent["body"]["messages"], [{"role": "user", "content": "hi"}])
            Provider.reply["/v1/messages"] = (200, {"content": [], "stop_reason": "refusal"}, {})
            with self.assertRaisesRegex(ai.Problem, "declined"):
                ai.ask("hi", channel="anthropic")

    def test_a_key_never_shows_in_an_error(self):
        Provider.reply["/v1/chat/completions"] = (401, {"error": {"message": f"Incorrect API key provided: {KEY}"}}, {})
        ai.change({"action": "save", "channel": "custom", "base": BASE, "key": KEY, "model": "m"})
        out = ai.test("custom")
        self.assertFalse(out["ok"])
        self.assertIn("401", out["error"])
        self.assertNotIn(KEY, out["error"])
        with open(paths.LOG_PATH, encoding="utf-8") if os.path.exists(paths.LOG_PATH) else open(os.devnull) as f:
            self.assertNotIn(KEY, f.read())

    def test_a_redirect_does_not_take_the_key_elsewhere(self):
        Provider.reply["/v1/chat/completions"] = (307, {}, {"Location": BASE + "/stolen"})
        ai.change({"action": "save", "channel": "custom", "base": BASE, "key": KEY, "model": "m"})
        self.assertFalse(ai.test("custom")["ok"])
        self.assertNotIn("/v1/stolen", [s["path"] for s in Provider.seen])

    def test_nothing_connected(self):
        with self.assertRaisesRegex(ai.Problem, "no AI"):
            ai.ask("hi")
        self.assertEqual(ai.test("groq"), {"ok": False, "error": "this channel is not set up"})


class Programs(unittest.TestCase):
    """The subscriptions: Claude Code, Gemini CLI and Codex, played by small Python scripts."""
    ANSWERS = {
        "claude": 'print(json.dumps({"is_error": False, "result": "pong from claude"}))',
        "gemini": 'print("Loaded cached credentials.\\n" + json.dumps({"response": "pong from gemini", "stats": {}}))',
        "codex": 'print("pong from codex")',
    }

    def setUp(self):
        fresh()
        self.dir = tempfile.mkdtemp(prefix="fxs-bin-", dir=DATA)
        self.path = mock.patch.object(ai, "_search_path", lambda: self.dir + os.pathsep + os.environ.get("PATH", ""))
        self.path.start()
        self.addCleanup(self.path.stop)

    def make(self, name, body):
        """A program called name that writes down how it was started and what it read, then runs body."""
        script = os.path.join(self.dir, name + ".py")
        with open(script, "w", encoding="utf-8") as f:
            f.write(textwrap.dedent(f"""\
                import json, os, sys, time
                with open({os.path.join(self.dir, name + '.seen')!r}, "w", encoding="utf-8") as f:
                    json.dump({{"args": sys.argv[1:], "stdin": sys.stdin.read(), "cwd": os.getcwd(), "files": os.listdir(".")}}, f)
                """) + body + "\n")
        if os.name == "nt":
            with open(os.path.join(self.dir, name + ".cmd"), "w") as f:
                f.write(f'@"{sys.executable}" "{script}" %*\n')
        else:
            exe = os.path.join(self.dir, name)
            with open(exe, "w") as f:
                f.write(f"#!{sys.executable}\nexec(open({script!r}).read())\n")
            os.chmod(exe, 0o755)

    def seen(self, name):
        with open(os.path.join(self.dir, name + ".seen"), encoding="utf-8") as f:
            return json.load(f)

    def test_each_program_is_asked_and_understood(self):
        for channel, program in (("claude_cli", "claude"), ("gemini_cli", "gemini"), ("codex_cli", "codex")):
            self.make(program, self.ANSWERS[program])
            self.assertTrue(next(c for c in ai.view()["channels"] if c["id"] == channel)["ready"])
            self.assertEqual(ai.ask("What moved the yen?", system="Be brief.", channel=channel), "pong from " + program)
            got = self.seen(program)
            self.assertEqual(got["stdin"], "Be brief.\n\nWhat moved the yen?")              # the text goes in by stdin, never as an argument
            self.assertEqual(os.path.realpath(got["cwd"]), os.path.realpath(ai.WORK_DIR))
            self.assertEqual(got["files"], [])                                             # it runs where there is nothing to read

    def test_claude_code_gets_no_tools(self):
        self.make("claude", self.ANSWERS["claude"])
        ai.change({"action": "save", "channel": "claude_cli", "model": "sonnet"})
        ai.ask("hi", channel="claude_cli")
        args = self.seen("claude")["args"]
        self.assertIn("-p", args)
        self.assertEqual(args[args.index("--model") + 1], "sonnet")
        self.assertIn("--tools", args)
        if os.name != "nt":                                                                # cmd.exe passes an empty argument on as ""
            self.assertEqual(args[args.index("--tools") + 1], "")
        self.assertIn("--no-session-persistence", args)

    def test_gemini_cli_may_only_read(self):
        self.make("gemini", self.ANSWERS["gemini"])
        ai.ask("hi", channel="gemini_cli")
        args = self.seen("gemini")["args"]
        self.assertEqual(args[args.index("--approval-mode") + 1], "plan")

    def test_an_expired_sign_in_says_what_to_do(self):
        self.make("claude", 'print(json.dumps({"is_error": True, "result": "Failed to authenticate: OAuth session expired"}))')
        out = ai.test("claude_cli")
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "signin:claude_cli")                                  # the page explains it with the command that fixes it
        self.make("claude", 'print(json.dumps({"is_error": True, "result": "Rate limit reached"}))')
        self.assertEqual(ai.test("claude_cli"), {"ok": False, "error": "Rate limit reached"})

    def test_a_program_that_hangs_is_given_up(self):
        self.make("gemini", "time.sleep(30)")
        with mock.patch.object(ai, "TIMEOUT", 2):
            self.assertIn("did not answer within 2 seconds", ai.test("gemini_cli")["error"])

    def test_a_program_that_is_not_there(self):
        with mock.patch.object(ai, "_search_path", lambda: self.dir):
            self.assertFalse(next(c for c in ai.view()["channels"] if c["id"] == "codex_cli")["ready"])
            self.assertEqual(ai.test("codex_cli"), {"ok": False, "error": "this channel is not set up"})

    def test_rubbish_from_a_program(self):
        self.make("gemini", 'print("Traceback: something broke")')
        self.assertIn("something broke", ai.test("gemini_cli")["error"])
        self.make("codex", 'sys.exit(3)')
        self.assertIn("code 3", ai.test("codex_cli")["error"])


if __name__ == "__main__":
    unittest.main()
