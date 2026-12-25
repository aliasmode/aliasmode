# show.py <json...>: the tampering answer and the raw values of Fingerprint Pro's playground
import json,sys,os
for p in sys.argv[1:]:
    try: d=json.load(open(p))
    except Exception as e: print(p,'-',e); continue
    b=None
    for k,v in d['got'].items():
        if '/api/event/' in k and v:
            try: b=json.loads(v)
            except Exception as e: b={'err':str(e)}
    if not b: print(os.path.basename(p),'no answer', d['text'][:80].replace('\n',' ')); continue
    r=b.get('raw_device_attributes',{}); t=b.get('tampering_details',{})
    print(f"{os.path.basename(p):26} tamper {b.get('tampering')} {b.get('tampering_confidence')} ml {b.get('tampering_ml_score')} anomaly {t.get('anomaly_score')} anti {t.get('anti_detect_browser')} | vm {b.get('virtual_machine')} {b.get('virtual_machine_ml_score')} | bot {b.get('bot')} | rare {b.get('rare_device')} {b.get('rare_device_percentile_bucket')} | susp {b.get('suspect_score')} | audio {r.get('audio')} geo {str(r.get('canvas',{}).get('geometry'))[:8]} text {str(r.get('canvas',{}).get('text'))[:8]} math {str(r.get('math'))[:8]} fonts {str(r.get('font_hash'))[:8]} arch {r.get('architecture')} gpu {str(r.get('webgl_basics',{}).get('renderer_unmasked'))[:60]}")
