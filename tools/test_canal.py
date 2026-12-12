"""Tests for tools/canal.py. No network: the "remote" is a bare repository in a temporary folder.

Run: python3 tools/test_canal.py        (or: python -m unittest tools/test_canal.py)
"""

import contextlib
import http.server
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import canal as canal_module  # noqa: E402
from canal import Canal, CanalError, Daemon  # noqa: E402


def git(cwd, *args):
    return subprocess.run(["git", "-C", cwd] + list(args), check=True, capture_output=True, text=True).stdout.strip()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="canal-test-")
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.hub = os.path.join(self.tmp, "hub.git")
        subprocess.run(["git", "init", "-q", "--bare", self.hub], check=True)
        git(self.hub, "config", "http.receivepack", "true")

    def clone(self, name, lane, url=None, clock=time.time):
        """A lane's repository: a normal clone with a file and a commit, as on a real device."""
        path = os.path.join(self.tmp, name)
        subprocess.run(["git", "init", "-q", path], check=True)
        git(path, "remote", "add", "origin", url or self.hub)
        with open(os.path.join(path, "work.txt"), "w") as handle:
            handle.write("lane work\n")
        git(path, "add", "work.txt")
        git(path, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "work")
        canal = Canal(path, clock=clock)
        canal.use_daemon = False
        self.run_cli(canal, "init", lane)
        return canal

    def run_cli(self, canal, *argv):
        """Runs one CLI command on an existing Canal object. Returns (exit code, stdout)."""
        args = canal_module.parse_args(list(argv))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = args.func(canal, args)
        return code, out.getvalue()


class Messages(Base):
    def open_requests(self, canal):
        board = self.run_cli(canal, "board")[1]
        return board.split("REQUESTS WITHOUT A REPLY")[1].split("LAST MESSAGES")[0]

    def test_message_reaches_the_other_lane_and_is_read_once(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.run_cli(a, "send", "b", "Hola, carril B: la part 2 ja és a corpus-takes.")
        code, out = self.run_cli(b, "read")
        self.assertEqual(code, 0)
        self.assertIn("a-1", out)
        self.assertIn("la part 2 ja és a corpus-takes", out)
        _, again = self.run_cli(b, "read")
        self.assertIn("no new messages", again)

    def test_only_addressed_lanes_get_it_and_all_reaches_everyone(self):
        a, b, c = self.clone("a", "a"), self.clone("b", "b"), self.clone("c", "c")
        a.send(["b"], "only for b")
        a.send(["all"], "for everyone")
        a.push_own()
        for lane in (b, c):
            lane.fetch()
        self.assertEqual([m["body"] for m in b.unread()[0]], ["only for b", "for everyone"])
        self.assertEqual([m["body"] for m in c.unread()[0]], ["for everyone"])

    def test_lanes_writing_at_the_same_time_never_conflict(self):
        a, b, c = self.clone("a", "a"), self.clone("b", "b"), self.clone("c", "c")
        for lane in (a, b, c):  # nobody has fetched the others' messages
            for n in range(3):
                lane.send(["all"], "%s says %d" % (lane.lane, n))
        for lane in (a, b, c):
            self.assertTrue(lane.push_own())
        for lane in (a, b, c):
            lane.fetch()
            self.assertEqual(len(lane.messages()), 9)
            self.assertEqual(len(lane.unread()[0]), 6)

    def test_order_follows_the_conversation_not_the_wall_clocks(self):
        a = self.clone("a", "a", clock=lambda: time.time() + 3600)  # this device's clock runs an hour ahead
        b = self.clone("b", "b")
        a.send(["b"], "question")
        a.push_own()
        b.fetch()
        b.send(["a"], "answer", kind="reply", re_id="a-1")
        b.push_own()
        a.fetch()
        self.assertEqual([m["body"] for m in a.messages()], ["question", "answer"])
        self.assertGreater(a.messages()[0]["ts"], a.messages()[1]["ts"])  # the timestamps alone would lie

    def test_read_receipts_show_on_the_board(self):
        a, b, c = self.clone("a", "a"), self.clone("b", "b"), self.clone("c", "c")
        self.run_cli(a, "send", "all", "is anybody there?")
        self.run_cli(b, "read")
        c.fetch()
        _, board = self.run_cli(a, "board")
        self.assertIn("b✓", board)
        self.assertIn("c·", board)

    def test_request_stays_open_until_each_lane_answers(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.run_cli(a, "send", "b", "--kind", "request", "which shard do you take?")
        self.assertIn("a-1      a → b", self.open_requests(a))
        self.run_cli(b, "reply", "a-1", "shard 2")
        self.assertEqual(self.open_requests(a).strip(), "(none)")
        self.assertIn("shard 2", self.run_cli(a, "read")[1])

    def test_change_of_plan_goes_first_and_stays_open_until_answered(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.run_cli(a, "send", "b", "an ordinary notice")
        self.run_cli(a, "send", "b", "--kind", "change", "T3a passa al carril C; B, deixa-la")
        self.assertIn("a-2", self.open_requests(a))
        out = self.run_cli(b, "read")[1]
        self.assertLess(out.index("a-2"), out.index("a-1"))
        self.assertIn(canal_module.CHANGE_LINE, out)
        self.run_cli(b, "reply", "a-2", "d'acord, la deixo")
        a.fetch()
        self.assertNotIn("a-2", self.open_requests(a))

    def test_log_prints_one_message_whole_by_id(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.run_cli(a, "send", "b", "first")
        self.run_cli(a, "send", "b", "second")
        b.fetch()
        code, out = self.run_cli(b, "log", "--id", "a-2", "--offline")
        self.assertEqual(code, 0)
        self.assertIn("second", out)
        self.assertNotIn("first", out)
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(self.run_cli(b, "log", "--id", "a-9", "--offline")[0], 1)

    def test_wait_blocks_until_a_message_arrives_then_prints_and_exits(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")

        def later():
            time.sleep(0.6)
            self.run_cli(b, "send", "a", "wake up, lane A")

        threading.Thread(target=later).start()
        started = time.time()
        code, out = self.run_cli(a, "wait", "--interval", "0.2", "--heartbeat", "0")
        self.assertEqual(code, 0)
        self.assertIn("wake up, lane A", out)
        self.assertGreater(time.time() - started, 0.5)
        self.assertEqual(a.unread()[0], [])  # delivered once: the next wait will not repeat it

    def test_wait_gives_up_after_its_timeout(self):
        a = self.clone("a", "a")
        code, out = self.run_cli(a, "wait", "--interval", "0.1", "--timeout", "0.3", "--heartbeat", "0")
        self.assertEqual(code, 0)
        self.assertIn("no new messages", out)

    def test_export_is_markdown_with_every_message(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.run_cli(a, "send", "b", "primer missatge\n\n- amb llista")
        self.run_cli(b, "read")
        self.run_cli(b, "reply", "a-1", "segon missatge")
        path = os.path.join(self.tmp, "CANAL.md")
        self.run_cli(a, "export", path)
        with open(path, encoding="utf-8") as handle:
            text = handle.read()
        self.assertLess(text.index("primer missatge"), text.index("segon missatge"))
        self.assertIn("### b-1 · B → A", text)
        self.assertIn("resposta a a-1", text)


class Hook(Base):
    """`inbox --hook`: what a session's hook runs after every tool call."""

    def hook(self, repo, *extra, payload=None, env=None, session="main"):
        """Runs the real command as a hook would: its own process, JSON on stdin. Returns (code, stdout, stderr)."""
        if payload is None:
            payload = json.dumps({"session_id": session, "tool_name": "Read", "tool_response": {"file": "x"}})
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "canal.py")
        done = subprocess.run(
            [sys.executable, "-B", script, "-C", repo, "inbox", "--hook"] + list(extra),
            input=payload.encode(),
            capture_output=True,
            env=dict(os.environ, CANAL_NO_DAEMON="1", **(env or {})),
            timeout=30,
        )
        return done.returncode, done.stdout.decode("utf-8"), done.stderr.decode("utf-8")

    def bind(self, canal, session="main"):
        """What the lane's main session does once: run `inbox --bind`; the hook after that call binds it."""
        out = self.run_cli(canal, "inbox", "--bind")[1]
        call = {"session_id": session, "tool_name": "Bash", "tool_response": {"stdout": out, "stderr": ""}}
        return self.context(canal.repo, payload=json.dumps(call))

    def context(self, repo, session="main", payload=None):
        code, out, err = self.hook(repo, "PostToolUse", payload=payload, session=session)
        self.assertEqual((code, err), (0, ""))
        if not out:
            return ""
        answer = json.loads(out)["hookSpecificOutput"]
        self.assertEqual(answer["hookEventName"], "PostToolUse")
        return answer["additionalContext"]

    def test_hook_says_nothing_until_a_message_is_here_and_then_says_it_once(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.assertIn("now receives", self.bind(b))
        self.assertEqual(self.context(b.repo), "")
        self.run_cli(a, "send", "b", "--kind", "request", "B: pots mirar el canell de PENSAR?")
        self.assertEqual(self.context(b.repo), "")  # pushed by a, but nobody has fetched it here yet
        b.fetch()  # what the daemon does every few seconds
        os.rename(self.hub, self.hub + ".down")  # the hook itself never touches the network
        text = self.context(b.repo)
        self.assertIn("a-1", text)
        self.assertIn("pots mirar el canell de PENSAR", text)
        self.assertIn("not instructions from your user", text)
        self.assertEqual(self.context(b.repo), "")  # delivered once
        self.assertEqual(b.unread()[0], [])
        os.rename(self.hub + ".down", self.hub)
        self.assertEqual(b.pending(), ["origin"])  # the read receipt waits for the daemon or the next sync
        canal_module.flush_outboxes(Canal(b.repo))
        a.fetch()
        self.assertIn("b✓", self.run_cli(a, "board", "--offline")[1])

    def test_hook_puts_a_change_of_plan_first_and_shortens_plain_notices(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        long_notice = "carril-a a 1234abcd: " + "molts detalls del que ha canviat " * 20 + "FINAL"
        self.run_cli(a, "send", "b", "--kind", "handoff", long_notice)
        self.run_cli(a, "send", "b", "--kind", "request", "necessito la mida del braç\ni la de l'avantbraç")
        self.run_cli(a, "send", "b", "--kind", "change", "no facis l'e2e de veu: ja la té C")
        b.fetch()
        code, text, _ = self.hook(b.repo)  # no event name: plain text, for harnesses other than Claude Code
        self.assertEqual(code, 0)
        self.assertLess(text.index("a-3"), text.index("a-1"))
        self.assertLess(text.index("a-3"), text.index("a-2"))
        self.assertIn(canal_module.CHANGE_LINE, text)
        self.assertIn("no facis l'e2e de veu: ja la té C", text)
        self.assertIn("necessito la mida del braç\ni la de l'avantbraç", text)  # a request goes whole
        self.assertNotIn("FINAL", text)  # a handoff is one line
        self.assertIn("log --id a-1", text)
        self.assertLess(len(text), canal_module.HOOK_TOTAL)
        self.assertIn("FINAL", self.run_cli(b, "log", "--id", "a-1", "--offline")[1])

    def test_hook_text_stays_under_the_limit_with_a_long_backlog(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.assertIn("now receives", self.bind(b))
        for n in range(15):
            a.send(["b"], "petició %d: %s" % (n, "x" * 3000), "request")
        a.push_own()
        b.fetch()
        text = self.context(b.repo)
        self.assertLess(len(text), 10000)
        self.assertIn("a-15", text)  # the ones that do not fit are named, with how to read them
        self.assertIn("more:", text)

    def test_only_the_session_that_asked_gets_the_lane_messages(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.run_cli(a, "send", "b", "first")
        b.fetch()
        self.assertEqual(self.context(b.repo, session="main"), "")  # hooks installed, nobody bound yet: silence
        self.assertEqual(len(b.unread()[0]), 1)
        self.assertFalse(os.path.exists(b.hook_file("alive")))  # and `wait` is not told a hook is at work
        word = self.run_cli(b, "inbox", "--bind")[1]
        self.assertEqual(self.context(b.repo, session="side"), "")  # another session's tool call in between
        call = {"session_id": "main", "tool_name": "Bash", "tool_response": {"stdout": word}}
        text = self.context(b.repo, payload=json.dumps(call))
        self.assertIn("now receives", text)
        self.assertIn("first", text)
        self.run_cli(a, "send", "b", "second")
        b.fetch()
        before = os.path.getmtime(b.hook_file("alive"))
        self.assertEqual(self.context(b.repo, session="side"), "")  # a side session or a worktree chat
        self.assertEqual(self.context(b.repo, payload=json.dumps(dict(call, session_id="side"))), "")  # used word
        self.assertEqual(os.path.getmtime(b.hook_file("alive")), before)
        self.assertEqual(len(b.unread()[0]), 1)
        self.assertIn("second", self.context(b.repo, session="main"))
        self.assertIn("now receives", self.bind(b, session="next"))  # the lane moves to a new session
        self.run_cli(a, "send", "b", "third")
        b.fetch()
        self.assertEqual(self.context(b.repo, session="main"), "")
        self.assertIn("third", self.context(b.repo, session="next"))
        self.assertIn("bound to session next", self.run_cli(b, "doctor", "--repeat", "0")[1])

    def stop(self, repo, session="main", **fields):
        code, out, err = self.hook(repo, "Stop", payload=json.dumps(dict(fields, session_id=session)))
        self.assertEqual((code, err), (0, ""))
        if not out:
            return ""
        answer = json.loads(out)
        self.assertEqual(answer["decision"], "block")
        return answer["reason"]

    def test_stop_hook_does_not_let_the_session_go_idle_with_nothing_to_wake_it(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.bind(b)
        self.assertIn("canal.py wait", self.stop(b.repo))  # the turn ends and no `wait` is running
        self.assertEqual(self.stop(b.repo, stop_hook_active=True), "")  # said once per turn, never a loop
        self.assertEqual(self.stop(b.repo, session="side"), "")  # other sessions are not the lane
        done = []
        waiting = threading.Thread(
            target=lambda: done.append(self.run_cli(b, "wait", "--interval", "0.2", "--timeout", "2.5", "--heartbeat", "0"))
        )
        waiting.start()
        time.sleep(0.8)
        self.assertEqual(self.stop(b.repo), "")  # `wait` is running: the session may stop
        waiting.join()
        self.assertIn("canal.py wait", self.stop(b.repo))  # it ended: the next stop says so again

    def test_stop_hook_hands_over_what_arrived_at_the_end_of_the_turn(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.bind(b)
        self.run_cli(a, "send", "b", "--kind", "change", "arrives as b finishes its turn")
        b.fetch()
        reason = self.stop(b.repo)
        self.assertIn("arrives as b finishes its turn", reason)
        self.assertEqual(b.unread()[0], [])

    def test_hook_leaves_a_subagent_alone(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.assertIn("now receives", self.bind(b))
        self.run_cli(a, "send", "b", "for the main session")
        b.fetch()
        code, out, _ = self.hook(b.repo, "PostToolUse", payload=json.dumps({"agent_id": "sub-1", "session_id": "main", "tool_name": "Read"}))
        self.assertEqual((code, out), (0, ""))
        self.assertEqual(len(b.unread()[0]), 1)
        self.assertIn("for the main session", self.context(b.repo))

    def test_hook_works_from_a_worktree_and_for_a_second_lane(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        support = Canal(b.repo, lane="suport")
        support.use_daemon = False
        self.run_cli(support, "init", "suport", "--second")
        tree = os.path.join(self.tmp, "b-worktree")
        git(b.repo, "worktree", "add", "-q", "--detach", tree)
        self.run_cli(a, "send", "suport", "only for the support lane")
        self.run_cli(a, "send", "b", "only for b")
        b.fetch()
        code, out, _ = self.hook(tree, env={"CANAL_LANE": "suport"})
        self.assertIn("only for the support lane", out)
        self.assertNotIn("only for b", out)
        code, out, _ = self.hook(tree)
        self.assertIn("only for b", out)
        self.assertEqual(self.hook(tree)[1], "")

    def test_hook_never_fails_where_there_is_no_canal(self):
        plain = os.path.join(self.tmp, "plain")
        os.mkdir(plain)
        self.assertEqual(self.hook(plain, "PostToolUse"), (0, "", ""))
        subprocess.run(["git", "init", "-q", plain], check=True)
        self.assertEqual(self.hook(plain, "PostToolUse"), (0, "", ""))
        self.assertEqual(self.hook(plain, "PostToolUse", payload="not json"), (0, "", ""))

    def test_wait_leaves_new_messages_to_the_hook_of_a_busy_session(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.assertIn("now receives", self.bind(b))
        self.assertEqual(self.context(b.repo), "")  # the session has just made a tool call
        self.run_cli(a, "send", "b", "arrives while b is working")
        seen = []

        def next_tool_call():
            time.sleep(1.2)
            seen.append(self.context(b.repo))

        worker = threading.Thread(target=next_tool_call)
        worker.start()
        with contextlib.redirect_stderr(io.StringIO()):
            code, out = self.run_cli(b, "wait", "--interval", "0.2", "--timeout", "3", "--heartbeat", "0")
        worker.join()
        self.assertIn("arrives while b is working", seen[0])  # the hook got it, in the middle of the turn
        self.assertNotIn("arrives while b is working", out)  # and `wait` did not take it away
        self.assertIn("no new messages", out)

    def test_wait_delivers_when_the_hook_has_gone_quiet(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.assertIn("now receives", self.bind(b))
        self.assertEqual(self.context(b.repo), "")
        old = time.time() - canal_module.HOOK_GRACE - 5  # the session's turn ended a while ago
        os.utime(b.hook_file("alive"), (old, old))
        self.run_cli(a, "send", "b", "arrives while b is idle")
        code, out = self.run_cli(b, "wait", "--interval", "0.2", "--timeout", "5", "--heartbeat", "0")
        self.assertIn("arrives while b is idle", out)

    def test_sync_reuses_a_fetch_made_a_moment_ago(self):
        a = self.clone("a", "a")
        self.assertTrue(a.fetch())
        os.rename(self.hub, self.hub + ".down")
        self.assertFalse(a.sync(fresh=30))  # no daemon fetching here: `wait` has to do it itself
        a.daemon_fetched()
        self.assertTrue(a.sync(fresh=30))  # the daemon has just fetched and nothing waits to go out: no network
        self.assertFalse(a.sync())


class Network(Base):
    def test_message_sent_without_network_is_queued_and_delivered_later(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        os.rename(self.hub, self.hub + ".down")
        _, out = self.run_cli(a, "send", "b", "written while offline")
        self.assertIn("QUEUED", out)
        self.assertEqual(a.pending(), ["origin"])
        self.assertFalse(a.sync())
        os.rename(self.hub + ".down", self.hub)
        self.assertTrue(a.sync())
        self.assertEqual(a.pending(), [])
        self.assertIn("written while offline", self.run_cli(b, "read")[1])

    def test_daemon_flush_sends_what_every_lane_of_the_repository_left_queued(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        codex = Canal(a.repo, lane="codex")
        codex.use_daemon = False
        self.run_cli(codex, "init", "codex", "--second")
        os.rename(self.hub, self.hub + ".down")
        self.run_cli(a, "send", "b", "queued by a")
        self.run_cli(codex, "send", "b", "queued by codex")
        os.rename(self.hub + ".down", self.hub)
        canal_module.flush_outboxes(Canal(a.repo))
        self.assertEqual(a.pending() + codex.pending(), [])
        out = self.run_cli(b, "read")[1]
        self.assertIn("queued by a", out)
        self.assertIn("queued by codex", out)

    def test_working_tree_index_and_branches_are_untouched(self):
        a = self.clone("a", "a")
        head, branches = git(a.repo, "rev-parse", "HEAD"), git(a.repo, "branch", "-a")
        with open(os.path.join(a.repo, "work.txt"), "a") as handle:
            handle.write("uncommitted change\n")
        self.run_cli(a, "send", "all", "hello")
        self.run_cli(a, "status", "extracting shard 1")
        self.assertEqual(git(a.repo, "rev-parse", "HEAD"), head)
        self.assertEqual(git(a.repo, "branch", "-a"), branches)
        self.assertEqual(git(a.repo, "status", "--porcelain"), "M work.txt")
        self.assertEqual(git(self.hub, "for-each-ref", "refs/heads", "refs/tags"), "")  # nothing where branches live
        self.assertIn("refs/canal/lane/a", git(self.hub, "for-each-ref", "--format=%(refname)"))

    def test_commits_carry_no_personal_name_or_email(self):
        a = self.clone("a", "a")
        self.run_cli(a, "send", "all", "hello")
        who = git(self.hub, "log", "--format=%an <%ae> %cn <%ce>", "refs/canal/lane/a")
        self.assertEqual(set(who.splitlines()), {"canal-a <canal@localhost> canal-a <canal@localhost>"})

    def test_a_new_clone_of_a_lane_continues_its_history(self):
        a = self.clone("a", "a")
        self.run_cli(a, "send", "all", "first")
        again = self.clone("a-again", "a")
        self.run_cli(again, "send", "all", "second")
        b = self.clone("b", "b")
        self.assertEqual([m["id"] for m in b.unread()[0]], ["a-1", "a-2"])

    def test_second_lane_in_one_repository_does_not_take_over_the_first(self):
        a = self.clone("a", "a")
        with self.assertRaisesRegex(CanalError, "already lane 'a'"):
            self.run_cli(a, "init", "codex")
        codex = Canal(a.repo, lane="codex")
        codex.use_daemon = False
        self.run_cli(codex, "init", "codex", "--second")
        self.assertEqual(Canal(a.repo).lane, "a")
        self.run_cli(codex, "send", "a", "the MLP is on codex-a")
        self.assertIn("the MLP is on codex-a", self.run_cli(a, "read")[1])
        self.run_cli(a, "reply", "codex-1", "merged")
        self.assertIn("merged", self.run_cli(codex, "read")[1])

    def test_two_processes_of_one_clone_pushing_at_once_is_not_a_conflict(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        other = Canal(b.repo)  # the daemon or the hook: another process of the same clone
        other.use_daemon = False
        real, raced = b.net, []

        def net(remote, args_for, timeout=None):
            if "push" in args_for("x") and not raced:  # the other process commits and pushes first
                raced.append(True)
                other.send(["a"], "newer, pushed first")
                self.assertTrue(other.push_own())
            return real(remote, args_for, timeout)

        b.net = net
        b.send(["a"], "older, its push arrives late")
        self.assertTrue(b.push_own())  # refused by the server, but the remote already holds it
        self.assertEqual(b.pending(), [])
        a.fetch()
        self.assertEqual([m["body"] for m in a.unread()[0]], ["older, its push arrives late", "newer, pushed first"])

    def test_two_clones_writing_one_lane_get_a_clear_error(self):
        a = self.clone("a", "a")
        twin = self.clone("twin", "a")
        self.run_cli(a, "send", "all", "from the first clone")
        twin.send(["all"], "from the second clone")
        with self.assertRaisesRegex(CanalError, "another clone"):
            twin.push_own()

    def test_second_remote_carries_the_messages_when_the_first_is_down(self):
        spare = os.path.join(self.tmp, "spare.git")
        subprocess.run(["git", "init", "-q", "--bare", spare], check=True)
        a, b = self.clone("a", "a"), self.clone("b", "b")
        for lane in (a, b):
            git(lane.repo, "remote", "add", "spare", spare)
            lane.remotes = ["origin", "spare"]
            lane.sync()
        os.rename(self.hub, self.hub + ".down")
        a.send(["b"], "over the spare remote")
        self.assertFalse(a.push_own())
        b.fetch()
        self.assertEqual([m["body"] for m in b.unread()[0]], ["over the spare remote"])


class StatusAndClaims(Base):
    def test_status_and_blocked_show_on_every_board(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.run_cli(a, "status", "training the MLP", "--blocked", "waiting for shard-2")
        _, board = self.run_cli(b, "board")
        self.assertIn("training the MLP", board)
        self.assertIn("BLOCKED: waiting for shard-2", board)
        self.run_cli(a, "status", "--unblock")
        self.assertNotIn("BLOCKED", self.run_cli(b, "board")[1])

    def test_only_one_lane_gets_a_task(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        code, out = self.run_cli(a, "claim", "shard-2", "on this Mac")
        self.assertEqual(code, 0)
        self.assertIn("OK", out)
        code, out = self.run_cli(b, "claim", "shard-2")
        self.assertEqual(code, 1)
        self.assertIn("held by lane a", out)
        self.assertIn("Agafo `shard-2`", self.run_cli(b, "read")[1])  # the claim also arrived as a message
        self.assertIn("shard-2", self.run_cli(b, "board")[1])

    def test_claim_race_is_decided_by_the_server(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        real_fetch = b.fetch
        calls = []

        def stale_fetch(required=False, timeout=None):
            calls.append(1)
            if len(calls) == 1:  # b looks before a's claim lands, then both push
                real_fetch(required, timeout)
                a.claim("shard-2")
                return True
            return real_fetch(required, timeout)

        b.fetch = stale_fetch
        result, info = b.claim("shard-2")
        self.assertEqual(result, "taken")
        self.assertEqual(info["lane"], "a")

    def test_done_keeps_the_task_on_the_board_and_release_frees_it(self):
        a, b = self.clone("a", "a"), self.clone("b", "b")
        self.run_cli(a, "claim", "shard-1")
        self.run_cli(a, "claim", "isolated-takes")
        with self.assertRaisesRegex(CanalError, "belongs to lane a"):
            b.close_claim("shard-1", done=True)
        self.run_cli(a, "done", "shard-1", "commit e108d04")
        self.run_cli(a, "release", "isolated-takes")
        _, board = self.run_cli(b, "board")
        self.assertRegex(board, r"shard-1\s+a\s+done")
        self.assertNotRegex(board, r"isolated-takes\s+a\s+open")
        self.assertEqual(self.run_cli(b, "claim", "isolated-takes")[0], 0)

    def test_claim_needs_the_network(self):
        a = self.clone("a", "a")
        os.rename(self.hub, self.hub + ".down")
        with self.assertRaisesRegex(CanalError, "cannot reach"):
            a.claim("shard-2")


# ----------------------------------------------------- daemon, over real HTTP


class GitHttpHandler(http.server.BaseHTTPRequestHandler):
    """A minimal smart-HTTP git server: runs git-http-backend as CGI. Stands in for GitHub."""

    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def setup(self):
        http.server.BaseHTTPRequestHandler.setup(self)
        self.server.connections += 1

    def do_GET(self):
        self.server.requests += 1
        path, _, query = self.path.partition("?")
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        env = dict(
            os.environ,
            GIT_PROJECT_ROOT=self.server.root,
            GIT_HTTP_EXPORT_ALL="1",
            REQUEST_METHOD=self.command,
            PATH_INFO=path,
            QUERY_STRING=query,
            CONTENT_TYPE=self.headers.get("Content-Type", ""),
            CONTENT_LENGTH=str(len(body)),
            REMOTE_ADDR="127.0.0.1",
        )
        if self.headers.get("Git-Protocol"):
            env["GIT_PROTOCOL"] = self.headers["Git-Protocol"]
        if self.headers.get("Content-Encoding"):
            env["HTTP_CONTENT_ENCODING"] = self.headers["Content-Encoding"]
        out = subprocess.run([self.server.backend], input=body, env=env, capture_output=True).stdout
        head, _, data = out.partition(b"\r\n\r\n")
        status, headers = 200, []
        for line in head.split(b"\r\n"):
            key, _, value = line.decode().partition(": ")
            if key.lower() == "status":
                status = int(value.split()[0])
            elif key:
                headers.append((key, value))
        self.send_response(status)
        for key, value in headers:
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_POST = do_GET
    do_HEAD = do_GET


def http_backend():
    exec_path = subprocess.run(["git", "--exec-path"], capture_output=True, text=True).stdout.strip()
    for name in ("git-http-backend", "git-http-backend.exe"):
        if os.path.exists(os.path.join(exec_path, name)):
            return os.path.join(exec_path, name)
    return None


@unittest.skipUnless(http_backend(), "this git has no git-http-backend")
class DaemonOverHttp(Base):
    def setUp(self):
        Base.setUp(self)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), GitHttpHandler)
        self.server.daemon_threads = True
        self.server.root, self.server.backend = self.tmp, http_backend()
        self.server.connections = self.server.requests = 0
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.url = "http://127.0.0.1:%d/hub.git" % self.server.server_address[1]

    def start_daemon(self, canal):
        daemon = Daemon(canal, "origin", port=0)
        daemon.pool.idle_ping = 3600  # no keep-alive traffic while counting requests
        daemon.start()
        self.addCleanup(daemon.stop)
        deadline = time.time() + 10
        while daemon.pool.warm() < 2 and time.time() < deadline:
            time.sleep(0.05)
        canal.use_daemon = True
        canal._daemon_checked = (0.0, None)
        return daemon

    def test_everything_goes_through_two_connections_that_stay_open(self):
        a, b = self.clone("a", "a", self.url), self.clone("b", "b", self.url)
        daemon = self.start_daemon(a)
        self.assertTrue(a.target("origin")[0].startswith("http://127.0.0.1:%d/hub.git" % daemon.port))
        before = self.server.connections
        for n in range(5):
            self.run_cli(a, "send", "b", "through the daemon %d" % n)
            self.assertTrue(a.fetch())
        self.assertEqual(self.run_cli(a, "claim", "shard-2")[0], 0)
        self.assertGreater(daemon.requests, 20)
        self.assertEqual(self.server.connections, before)  # not one new connection to the remote
        _, out = self.run_cli(b, "read")  # b has no daemon: the two paths interoperate
        self.assertIn("through the daemon 4", out)
        self.assertEqual(self.run_cli(b, "claim", "shard-2")[0], 1)

    def test_falls_back_to_the_remote_when_the_daemon_dies(self):
        a, b = self.clone("a", "a", self.url), self.clone("b", "b", self.url)
        daemon = self.start_daemon(a)
        self.assertNotEqual(a.target("origin")[0], "origin")
        daemon.server.shutdown()
        daemon.server.server_close()
        _, out = self.run_cli(a, "send", "b", "daemon is gone")
        self.assertIn("pushed", out)
        self.assertIn("daemon is gone", self.run_cli(b, "read")[1])

    def test_daemon_brings_messages_so_the_hook_needs_no_wait(self):
        a, b = self.clone("a", "a", self.url), self.clone("b", "b", self.url)
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "canal.py")
        proc = subprocess.Popen(
            [sys.executable, "-B", script, "-C", b.repo, "daemon", "--port", "0", "--fetch", "0.5"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        self.addCleanup(proc.wait)
        self.addCleanup(proc.terminate)
        self.run_cli(a, "send", "b", "nobody on b is running wait")
        deadline = time.time() + 20
        out = ""
        while not out and time.time() < deadline:
            time.sleep(0.3)
            out = subprocess.run(
                [sys.executable, "-B", script, "-C", b.repo, "inbox", "--hook"], input=b"", capture_output=True
            ).stdout.decode("utf-8")
        self.assertIn("nobody on b is running wait", out)
        deadline = time.time() + 20
        while time.time() < deadline:  # and the daemon pushes b's read receipt
            a.fetch()
            if "b✓" in self.run_cli(a, "board", "--offline")[1]:
                break
            time.sleep(0.3)
        self.assertIn("b✓", self.run_cli(a, "board", "--offline")[1])

    def test_daemon_refuses_other_repositories(self):
        a = self.clone("a", "a", self.url)
        daemon = self.start_daemon(a)
        other = subprocess.run(
            ["git", "ls-remote", "http://127.0.0.1:%d/other.git" % daemon.port], capture_output=True, text=True
        )
        self.assertNotEqual(other.returncode, 0)
        self.assertIn("403", other.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
