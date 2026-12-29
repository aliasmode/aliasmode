# python pm.py <procmon csv> <out json>: the registry values, files and folders that the browsers read, each once with its count and first detail
import csv, json, sys, re, collections
csv.field_size_limit(1 << 26); out = collections.defaultdict(dict); ops = collections.Counter()
own = re.compile(r'(\\osp-|\\rt\\|\\out\\|\\packs-served|\\apostate|\\profiles?-|\\GetToken|\\_temp\\|\\Temp\\)', re.I)
with open(sys.argv[1], encoding='utf-8-sig', errors='replace', newline='') as f:
    r = csv.reader(f); head = next(r); ix = {n: head.index(n) for n in ('Process Name', 'Operation', 'Path', 'Result', 'Detail')}
    for x in r:
        if len(x) < len(head): continue
        p = x[ix['Process Name']].lower()
        if p not in ('chrome.exe', 'aliasmode.exe', 'firefox.exe', 'plugin-container.exe', 'private_browsing.exe'): continue
        op, path, res, det = x[ix['Operation']], x[ix['Path']], x[ix['Result']], x[ix['Detail']]; ops[p + ' ' + op] += 1
        if op not in ('RegQueryValue', 'RegOpenKey', 'RegEnumKey', 'RegEnumValue', 'RegQueryKey', 'CreateFile', 'QueryDirectory', 'Load Image', 'QueryNameInformationFile', 'QuerySizeInformationVolume', 'QueryFullSizeInformationVolume', 'QueryInformationVolume', 'QueryAttributeInformationVolume', 'DeviceIoControl', 'FileSystemControl', 'TCP Connect', 'UDP Send', 'RegSetValue', 'RegCreateKey'): continue
        if op in ('CreateFile', 'Load Image', 'QueryDirectory') and own.search(path): continue
        k = op + '|' + path + '|' + res; d = out[p]
        if k in d: d[k][0] += 1
        else: d[k] = [1, det[:240]]
json.dump({'ops': ops, 'reads': out}, open(sys.argv[2], 'w')); print({p: len(d) for p, d in out.items()}, sum(ops.values()))
