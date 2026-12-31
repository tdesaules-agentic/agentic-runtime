"""Verify an App-created terminal through a real remote hc-tui PTY on Xvfb."""
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import shlex
import struct
import subprocess
import termios
import time


lab = Path(os.environ["LAB"])
os.chdir(Path.home())


def call(*args):
    result = subprocess.run(args, stdout=subprocess.PIPE, timeout=12)
    if result.returncode:
        raise RuntimeError(f"{args[0]} {args[1]}: {result.stdout[:350]!r}")
    return json.loads(result.stdout)


def window():
    process = subprocess.Popen(["herdr-app"], stderr=(lab / "app.log").open("ab"))
    for _ in range(60):
        if process.poll() is not None:
            break
        if (lab / "app/herdr-app.sock").is_socket():
            if subprocess.run(["herdr-app", "status"], capture_output=True, timeout=5).returncode == 0:
                return process
        time.sleep(0.1)
    process.terminate()
    raise RuntimeError("App window did not open")


def tui():
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 42, 145, 0, 0))
    client = subprocess.Popen(["hc-tui", "--remote", "core-lab"], stdin=slave, stdout=slave,
                              stderr=slave, start_new_session=True)
    os.close(slave)
    try:
        screen = b""
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if not select.select([master], [], [], 0.3)[0]:
                continue
            data = os.read(master, 65536)
            screen += data
            if b"\x1b[6n" in data:
                os.write(master, b"\x1b[1;1R")
            if b"\x1b[c" in data:
                os.write(master, b"\x1b[?1;2c")
            if b"CORE_LAB_FROM_APP" in screen:
                break
        else:
            raise RuntimeError("App terminal was not visible in hc-tui")
        os.write(master, b"echo CORE_LAB_FROM_TUI\r")
        for _ in range(50):
            output = subprocess.check_output(["hc", "read", terminal, "--lines", "20"], timeout=5)
            if b"\nCORE_LAB_FROM_TUI\n" in output:
                break
            time.sleep(0.1)
        else:
            raise RuntimeError("TUI input did not reach the App terminal")
        # Create a second terminal from the TUI and identify it through hc.
        os.write(master, b"\x02")
        time.sleep(0.15)
        os.write(master, b"c")
        confirmed = False
        for _ in range(50):
            if select.select([master], [], [], 0.1)[0]:
                screen += os.read(master, 65536)
            if not confirmed and b"new tab" in screen and b"save" in screen:
                os.write(master, b"\r")
                confirmed = True
            others = [t["address"] for t in call("hc", "ls")["terminals"]
                      if t["address"].startswith("core-lab/") and t["address"] != terminal]
            if len(others) == 1:
                break
            time.sleep(0.1)
        else:
            plain = re.sub(rb"\x1b\[[0-9;?<>:]*[a-zA-Z]", b"", screen)
            text = " ".join(plain.decode(errors="ignore").split())
            raise RuntimeError(f"TUI did not create a remote terminal: {text[-690:]!r}")
        os.write(master, b"\x02q")
        client.wait(timeout=5)
        return others[0]
    finally:
        os.close(master)
        if client.poll() is None:
            client.terminate()
            client.wait(timeout=5)


try:
    via = shlex.join(["/usr/bin/ssh", "-F", str(lab / "ssh.conf"), "core-lab"])
    machine = call("hc", "machine", "add", "--via", via, "--name", "core-lab")
    app = window()
    for attempt in range(30):
        try:
            space = call("herdr-app", "do", "space.new", "--name", "Probe", "--machine", "core-lab",
                         "--folder", "/workspace/alpha", "--argv", '["/bin/bash"]')
            break
        except RuntimeError as err:
            if "no machine called" not in str(err) or attempt == 29:
                raise
            time.sleep(0.2)
    terminal = space["terminal"]
    assert terminal.startswith("core-lab/")
    call("hc", "send", terminal, "echo CORE_LAB_FROM_APP")
    pid = call("hc", "get", terminal)["foreground"]["pid"]
    call("herdr-app", "do", "window.close")
    app.wait(timeout=8)
    second = tui()
    app = window()
    for _ in range(60):
        spaces = call("herdr-app", "ls")["spaces"]
        terminals = [(s["id"], t["id"], p["terminal"]) for s in spaces
                     for t in s["tabs"] for p in t["terminals"]]
        if (space["space"], space["tab"], terminal) in terminals and any(
                address == second for _, _, address in terminals):
            break
        time.sleep(0.1)
    else:
        raise RuntimeError("Shared layout did not survive reconnect")
    assert call("hc", "get", terminal)["foreground"]["pid"] == pid
    print("App → hc-tui → App: same remote space, tab, terminal and PID", machine["id"], terminal)
    print("hc-tui → App: second remote terminal", second)
    call("herdr-app", "do", "window.close")
    app.wait(timeout=8)
finally:
    if "app" in globals() and app.poll() is None:
        app.terminate()
        app.wait(timeout=5)
    for sock in (lab / "run/hc-tui-ssh").glob("*"):
        if sock.is_socket():
            subprocess.run(["ssh", "-S", str(sock), "-O", "exit", "core-lab"], timeout=5)
    subprocess.run(["hc", "server", "stop"], timeout=8)
