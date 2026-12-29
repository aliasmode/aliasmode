# python pmw.py <procmon csv> <out json>: what a browser writes on the computer outside of its own profile folder: registry, files, new processes
import csv, json, sys, re, collections
csv.field_size_limit(1 << 26); out = collections.defaultdict(dict); ops = collections.Counter()
own = re.compile(r'\\(side-|fflook-)[^\\]*\\', re.I)
keep = {'RegSetValue', 'RegCreateKey', 'RegDeleteValue', 'RegDeleteKey', 'RegRenameKey', 'WriteFile', 'SetRenameInformationFile', 'SetRenameInformationEx', 'SetDispositionInformationFile', 'SetDispositionInformationEx', 'Process Create', 'CreatePipe'}
with open(sys.argv[1], encoding='utf-8-sig', errors='replace', newline='') as f:
    r = csv.reader(f); head = next(r); ix = {n: head.index(n) for n in ('Process Name', 'Operation', 'Path', 'Result', 'Detail')}
    for x in r:
        if len(x) < len(head): continue
        p, op, path, res, det = (x[ix[k]] for k in ('Process Name', 'Operation', 'Path', 'Result', 'Detail')); p = p.lower()
        made = op == 'CreateFile' and res == 'SUCCESS' and re.search(r'OpenResult: (Created|Overwritten|Superseded)', det)
        if op not in keep and not made: continue
        mine = p in ('chrome.exe', 'aliasmode.exe', 'firefox.exe', 'plugin-container.exe', 'private_browsing.exe', 'chrome_crashpad_handler.exe', 'crashhelper.exe', 'updater.exe', 'default-browser-agent.exe', 'pingsender.exe')
        if not mine and not own.search(path + det): 
            if op != 'Process Create': continue
        if op == 'RegCreateKey' and 'REG_CREATED_NEW_KEY' not in det: continue
        if own.search(path) and op != 'Process Create': continue
        ops[p + ' ' + op] += 1; k = ('Made' if made else op) + '|' + path + '|' + res; d = out[p]
        if k in d: d[k][0] += 1
        else: d[k] = [1, det[:400]]
json.dump({'ops': ops, 'writes': out}, open(sys.argv[2], 'w')); print({p: len(d) for p, d in out.items()})
