"""python nobo.py <guard.py> [args]: the guard, with a launcher that adds no ad blocker (it holds requests back while it loads its lists)"""
import runpy, sys, os
import camoufox.utils as u, camoufox.addons as a
u.add_default_addons = lambda *x, **k: None
sys.argv = sys.argv[1:]; sys.path.insert(0, os.path.dirname(os.path.abspath(sys.argv[0])))
runpy.run_path(sys.argv[0], run_name="__main__")
