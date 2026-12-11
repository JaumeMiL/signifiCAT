#!/usr/bin/env python3
"""End-to-end trial of tools/canal.py: two lanes on this machine, real processes, measured delivery time.

    python3 tools/canal_trial.py                      # local bare repository, no network
    python3 tools/canal_trial.py --remote <url>       # a real remote (creates and then deletes two trial refs there)
    python3 tools/canal_trial.py --remote <url> --daemon

Each round starts `canal.py wait` for lane trial-y, sends a message from lane trial-x and stops the clock
when `wait` exits with the message, which is the moment the receiving session would wake up.
"""

import argparse
import os
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

CANAL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "canal.py")


def canal(repo, *args, **kwargs):
    return subprocess.run([sys.executable, CANAL, "-C", repo] + list(args), capture_output=True, text=True, **kwargs)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--remote", help="remote URL or path (default: a new local bare repository)")
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--daemon", action="store_true", help="run `canal.py daemon` for both lanes (http remotes only)")
    parser.add_argument("--dir", help="where to put the two repositories (default: a temporary folder)")
    parser.add_argument("--keep", action="store_true", help="leave the trial refs on the remote")
    args = parser.parse_args()

    root = tempfile.mkdtemp(prefix="canal-trial-", dir=args.dir)
    remote = args.remote
    if not remote:
        remote = os.path.join(root, "hub.git")
        subprocess.run(["git", "init", "-q", "--bare", remote], check=True)
    lanes = {"trial-x": os.path.join(root, "x"), "trial-y": os.path.join(root, "y")}
    daemons = []
    try:
        for lane, repo in lanes.items():
            subprocess.run(["git", "init", "-q", repo], check=True)
            subprocess.run(["git", "-C", repo, "remote", "add", "origin", remote], check=True)
            if args.daemon:
                daemons.append(subprocess.Popen([sys.executable, CANAL, "-C", repo, "daemon"], stdout=subprocess.PIPE, text=True))
        for daemon in daemons:  # wait for "connected"
            started = time.time()
            for line in daemon.stdout:
                if "connected" in line:
                    print("daemon %s after %.1f s" % (line.strip(), time.time() - started), flush=True)
                    break
        for lane, repo in lanes.items():
            started = time.time()
            done = canal(repo, "init", lane)
            if done.returncode != 0:
                sys.exit("init %s failed: %s" % (lane, done.stderr))
            print("init %s: %.1f s" % (lane, time.time() - started), flush=True)

        x, y = lanes["trial-x"], lanes["trial-y"]
        sends, deliveries = [], []
        for n in range(1, args.rounds + 1):
            waiter = subprocess.Popen(
                [sys.executable, CANAL, "-C", y, "wait", "--heartbeat", "0"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True
            )
            time.sleep(2.0)  # the receiving lane is already idle and polling
            started = time.time()
            sent = canal(x, "send", "trial-y", "ping %d" % n)
            send_time = time.time() - started
            out, _ = waiter.communicate(timeout=600)
            delivery = time.time() - started
            ok = ("ping %d" % n) in out and "QUEUED" not in sent.stdout
            sends.append(send_time)
            deliveries.append(delivery)
            print("round %d: send %.1f s, delivered and woken after %.1f s %s" % (n, send_time, delivery, "" if ok else "(PROBLEM: %s)" % sent.stdout.strip()), flush=True)
        print(
            "delivery: median %.1f s, min %.1f s, max %.1f s over %d rounds (send alone: median %.1f s)"
            % (statistics.median(deliveries), min(deliveries), max(deliveries), len(deliveries), statistics.median(sends))
        )
    finally:
        if args.remote:  # clean up through the daemon while it still holds a connection
            sys.path.insert(0, os.path.dirname(CANAL))
            import canal as canal_module

            link = canal_module.Canal(lanes["trial-x"])
            refs = [":refs/canal/lane/%s" % lane for lane in lanes]
            try:
                if not args.keep:
                    link.net("origin", lambda target: ["push", "--quiet", target] + refs)
                left = link.net("origin", lambda target: ["ls-remote", target, "refs/canal/*"]).strip()
                print("refs/canal/* left on the remote: %s" % (left or "none"), flush=True)
            except canal_module.CanalError as error:
                print("CLEANUP PROBLEM, check the remote by hand: %s" % error, flush=True)
        for daemon in daemons:
            daemon.terminate()
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    main()
