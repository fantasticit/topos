"""在候选产物或已知修复上运行选定的上游回归测试。"""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys


DJANGO_TEST = re.compile(r"([a-zA-Z0-9_]+)(?: \(([a-zA-Z0-9_.]+)\))")


def command(case):
    repo = case["repo"]
    python = case["python"]
    tests = case["fail_tests"] + case["pass_tests"]
    if repo == "django/django":
        return [python, "tests/runtests.py", "--parallel=1", "--verbosity=2", *tests]
    return [
        python, "-m", "pytest", "-q", "--tb=short", "-o", "addopts=",
        "-o", "filterwarnings=default", *tests,
    ]


def restore_tests(case, workspace):
    baseline = Path(case["fixture"])
    for name in case["protected_files"]:
        source = baseline / name
        target = workspace / name
        if target.is_symlink() or target.is_file():
            target.unlink()
        if source.is_file():
            target.parent.mkdir(exist_ok=True, parents=True)
            shutil.copy2(source, target)


def apply_patch(workspace, patch):
    return subprocess.run(
        ["git", "apply", "--whitespace=nowarn", str(patch)],
        cwd=workspace, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=15,
    )


def diagnostics(result, repo):
    output = result.stdout + "\n" + result.stderr
    if repo == "django/django":
        failures = [
            label for tag, label in re.findall(r"^(FAIL|ERROR): (.+)$", output, re.M)
        ]
        completed = bool(re.search(r"^Ran \d+ tests? in ", output, re.M))
        errors = len(re.findall(r"^ERROR:", output, re.M))
        passed = re.search(r"^Ran (\d+) tests?", output, re.M)
    else:
        failures = re.findall(r"^(?:FAILED|ERROR) ([^\n]+)", output, re.M)
        completed = bool(re.search(r"\b\d+ (?:passed|failed|skipped|xfailed)\b", output))
        errors = sum(line.startswith("ERROR ") for line in output.splitlines())
        passed = re.search(r"\b(\d+) passed\b", output)
    skipped = re.search(r"\bskipped(?:=|:\s*|\s+)(\d+)\b|\b(\d+) skipped\b", output)
    status = "passed"
    if result.returncode:
        status = "test-error" if errors or not completed else "behavior-failure"
    return {
        "status": status,
        "exitCode": result.returncode,
        "completed": completed,
        "failedTests": [label[:280] for label in failures[:20]],
        "passedTests": int(passed.group(1)) if passed else None,
        "skippedTests": int(next(group for group in skipped.groups() if group)) if skipped else 0,
    }


def test(case, workspace):
    env = {
        "PATH": os.environ.get("PATH", os.defpath),
        "HOME": str(workspace),
        "PYTHONPATH": os.pathsep.join([str(workspace), str(workspace / "src")]),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1",
        "PYTHONHASHSEED": "0",
        "TZ": "UTC",
        "LC_ALL": "C.UTF-8",
    }
    try:
        result = subprocess.run(
            command(case), cwd=workspace, env=env, capture_output=True, text=True, errors="replace",
            timeout=case.get("test_timeout", 50),
        )
    except subprocess.TimeoutExpired:
        return {"status": "test-timeout", "failedTests": [], "completed": False}
    return diagnostics(result, case["repo"])


def verify(case, workspace):
    restore_tests(case, workspace)
    patch = apply_patch(workspace, case["test_patch"])
    if patch.returncode:
        return {"status": "test-patch-conflict", "failedTests": [], "completed": False}
    result = test(case, workspace)
    expected = len(case["fail_tests"]) + len(case["pass_tests"])
    if result["status"] == "passed" and (
        result["skippedTests"] or not result["completed"] or (result["passedTests"] or 0) < expected
    ):
        result["status"] = "incomplete-test-execution"
    return result


def main():
    case = json.loads(Path(sys.argv[1]).read_text())
    result = verify(case, Path.cwd())
    print(json.dumps(result))
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(main())
