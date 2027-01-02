# hang.py <firefox repo> <program> <out dir> <systems> <minutes>: repeats one test and writes down the stacks of every process when it does not end
import os, signal, subprocess, sys, time
repo, exe, out, systems, minutes = sys.argv[1:6]; here = os.path.dirname(os.path.abspath(__file__)); os.makedirs(out, exist_ok=True)
env = {**os.environ, "CAMOUFOX_EXECUTABLE_PATH": exe, "GUARDS": f"{repo}/browser/tests/playwright/patches", "SYSTEMS": systems}
end = time.time() + float(minutes) * 60; runs = hangs = 0; rows = open(f"{out}/rows.txt", "w")
while time.time() < end and hangs < 5:
    runs += 1; path = f"{out}/run.log"; start = time.time()
    with open(path, "wb") as log:
        p = subprocess.Popen([sys.executable, "-u", f"{here}/nobo.py", f"{here}/steps.py", "--binary", exe], stdout=log, stderr=subprocess.STDOUT, cwd=repo, env=env, start_new_session=True)
        try: code = p.wait(60)
        except subprocess.TimeoutExpired:
            code = "HANG"; hangs += 1; d = f"{out}/hang{hangs}"; os.makedirs(d)
            ps = subprocess.run(["ps", "-axo", "pid,ppid,pcpu,etime,command"], capture_output=True, text=True).stdout.split("\n")
            ours = [l for l in ps if "AliasMode.app/Contents" in l and "python" not in l]; open(f"{d}/ps.txt", "w").write("\n".join(l[:300] for l in ours))
            jobs = [subprocess.Popen(["sudo", "sample", l.split()[0], "3", "-mayDie", "-file", f"{d}/{l.split()[0]}.txt"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) for l in ours]
            for j in jobs: j.wait(60)
            subprocess.run(["sudo", "chmod", "-R", "a+r", d]); os.replace(path, f"{d}/run.log") if False else open(f"{d}/run.log", "wb").write(open(path, "rb").read())
            os.killpg(p.pid, signal.SIGKILL)
    subprocess.run(["pkill", "-9", "-f", "AliasMode.app/Contents"], capture_output=True); time.sleep(0.3)
    print(runs, code, f"{time.time() - start:.1f}", file=rows, flush=True)
    if code not in (0, "HANG"): open(f"{out}/bad{runs}.log", "wb").write(open(path, "rb").read()[-20000:])
print(f"{hangs} of {runs} hang")
