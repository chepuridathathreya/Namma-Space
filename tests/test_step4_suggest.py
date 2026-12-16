import os
import sys
import tempfile
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "pipeline"))
from step4_tag_places import suggestion_plan


def test_suggestion_plan():
    with tempfile.TemporaryDirectory() as root:
        finder, run, done = os.path.join(root, "python.exe"), os.path.join(root, "run"), os.path.join(root, "pois_suggested.json")
        args = SimpleNamespace(suggest=False, no_suggest=False)
        assert suggestion_plan(args, finder, run, done)[0] is False and "no automatic POI finder" in suggestion_plan(args, finder, run, done)[1]
        open(finder, "w").close()
        assert "no STEP 1 run" in suggestion_plan(args, finder, run, done)[1]
        os.makedirs(os.path.join(run, "colmap"))
        assert suggestion_plan(args, finder, run, done)[0] is True
        open(done, "w").close()
        assert suggestion_plan(args, finder, run, done)[0] is False
        assert suggestion_plan(SimpleNamespace(suggest=True, no_suggest=False), finder, run, done)[0] is True
        assert suggestion_plan(SimpleNamespace(suggest=True, no_suggest=True), finder, run, done)[0] is False


if __name__ == "__main__":
    test_suggestion_plan()
    print("ok")
