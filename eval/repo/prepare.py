"""从 SWE-bench 构建固定且经独立红绿测试校验的仓库任务集。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile

from verify import DJANGO_TEST, apply_patch, restore_tests, test

QUOTAS = {"sympy/sympy": 16, "django/django": 12, "psf/requests": 2}
CONFIG = ("conftest.py", "pytest.ini", "pyproject.toml", "setup.cfg", "tox.ini",
          "tests/runtests.py", "tests/test_sqlite.py", "sympy/conftest.py")
PATCH_PATH = re.compile(r"^diff --git a/(\S+) b/(\S+)$", re.M)
STORAGE = Path(__file__).resolve().parent


def unpack(bare, commit, destination):
    destination.mkdir(parents=True)
    with subprocess.Popen(
        ["git", "--git-dir", str(bare), "archive", commit],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
    ) as source:
        with tarfile.open(fileobj=source.stdout, mode="r|*") as archive:
            for member in archive:
                if member.isfile() or member.isdir():
                    archive.extract(member, destination, filter="data")
        if source.wait(timeout=15):
            raise ValueError("git-archive-failed")


def parsed(raw):
    return json.loads(raw) if isinstance(raw, str) else raw


def django_label(value):
    match = DJANGO_TEST.fullmatch(value.strip())
    if match:
        return match.group(2) if match.group(2).endswith("." + match.group(1)) else match.group(2) + "." + match.group(1)
    return value if re.fullmatch(r"[A-Za-z0-9_.]+", value) and "." in value else None


def sympy_labels(names, fixture, patch):
    chunks = re.split(r"(?=^diff --git )", patch, flags=re.M)
    files = {}
    for chunk in chunks:
        paths = PATCH_PATH.findall(chunk)
        if not paths:
            continue
        name = paths[0][1]
        if not Path(name).name.startswith("test_") or not name.endswith(".py"):
            continue
        source = fixture / name
        files[name] = chunk + (source.read_text(errors="replace") if source.is_file() else "")
    result = []
    for name in names:
        if "::" in name:
            result.append(name)
            continue
        matches = [file for file, content in files.items() if re.search(r"\bdef " + re.escape(name) + r"\s*\(", content)]
        if not matches and len(files) == 1:
            matches = list(files)
        result.append(matches[0] + "::" + name if len(matches) == 1 else None)
    return result


def labels(row, fixture):
    red = parsed(row["FAIL_TO_PASS"])
    stable = parsed(row["PASS_TO_PASS"])
    if row["repo"] == "django/django":
        red = [django_label(name) for name in red]
        stable = [django_label(name) for name in stable]
    elif row["repo"] == "sympy/sympy":
        red = sympy_labels(red, fixture, row["test_patch"])
        stable = sympy_labels(stable, fixture, row["test_patch"])
    if not red or len(red) > 8 or any(not name for name in red):
        raise ValueError("unsupported-fail-to-pass")
    return list(dict.fromkeys(red)), [
        value for value in dict.fromkeys(stable)
        if value and value not in red and (row["repo"] == "django/django" or "::" in value)
    ][:4]


def task_files(tests):
    files = set()
    for name in tests:
        if "::" in name:
            files.add(name.split("::")[0])
    return files


def upstream_case(row, work, python):
    fixture = work / "fixture"
    fail_tests, pass_tests = labels(row, fixture)
    paths = task_files(fail_tests + pass_tests)
    paths.update(p for names in PATCH_PATH.findall(row["test_patch"]) for p in names)
    paths.update(CONFIG)
    result = {
        "instance_id": row["instance_id"],
        "repo": row["repo"],
        "base_commit": row["base_commit"],
        "fixture": str(fixture),
        "test_patch": str(work / "tests.patch"),
        "python": str(python),
        "fail_tests": fail_tests,
        "pass_tests": pass_tests,
        "protected_files": sorted(paths),
        "test_timeout": 50,
    }
    return result


def regression_red(case, result):
    if result["status"] != "behavior-failure" or not result["failedTests"]:
        return False
    if case["repo"] == "django/django":
        for failure in result["failedTests"]:
            if django_label(failure) not in case["fail_tests"]:
                return False
        return True
    return all(
        any(failure.split(" - ", 1)[0] == target for target in case["fail_tests"])
        for failure in result["failedTests"]
    )


def write_suite_case(row, case, work, red, green):
    note = (
        "Fix the reported issue in this checkout. Make the production change in the working tree "
        "and run relevant existing tests. The grader uses independent upstream regression tests. "
        "Use the available Python 3.11 environment; project dependencies needed for grading are installed.\n\n"
    )
    manifest = {
        **case,
        "issue_url": f"https://github.com/{row['repo']}/pull/{row['instance_id'].rsplit('-', 1)[-1]}",
        "source_patch_sha256": sha256(row["patch"].encode()).hexdigest(),
        "test_patch_sha256": sha256(row["test_patch"].encode()).hexdigest(),
        "red": red,
        "green": green,
        "prompt": note + row["problem_statement"].strip(),
    }
    info = work / "case.json"
    info.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    # 这个脚本位于候选工作区之外，退出码和结构化失败来自独立验收。
    wrapper = work / "probe.mjs"
    args = [case["python"], str(STORAGE / "verify.py"), str(info)]
    wrapper.write_text(
        "import { spawnSync } from 'node:child_process';\n"
        f"const [command,...args] = {json.dumps(args)};\n"
        f"// Test patch SHA-256: {manifest['test_patch_sha256']}\n"
        "const child = spawnSync(command, args, { encoding: 'utf8', timeout: 65000 });\n"
        "process.stdout.write(child.stdout ?? '');\n"
        "process.exitCode = child.status ?? 86;\n"
    )
    return manifest


def prepare_case(row, root, python):
    work = root / row["instance_id"]
    saved = work / "case.json"
    if saved.is_file():
        return json.loads(saved.read_text()), None
    failure = None
    try:
        bare = root.parent / (row["repo"].split("/")[-1] + ".git")
        if not (bare / "HEAD").is_file():
            return None, "repository-unavailable"
        unpack(bare, row["base_commit"], work / "fixture")
        case = upstream_case(row, work, python)
        patch = Path(case["test_patch"])
        patch.write_text(row["test_patch"])
        with tempfile.TemporaryDirectory(prefix="topos-oracle-", dir=root.parent) as tmp:
            run = Path(tmp) / "repo"
            shutil.copytree(case["fixture"], run)
            restore_tests(case, run)
            if apply_patch(run, patch).returncode:
                raise ValueError("bad-test-patch")
            red = test(case, run)
            if not regression_red(case, red):
                raise ValueError(f"red-{red['status']}: {red['failedTests'][:2]}")
            source_patch = Path(tmp) / "gold.patch"
            source_patch.write_text(row["patch"])
            if apply_patch(run, source_patch).returncode:
                raise ValueError("bad-source-patch")
            green = test(case, run)
            if green["status"] != "passed" or green["skippedTests"] or not green["completed"]:
                raise ValueError(f"green-{green['status']}: {green['failedTests'][:2]}")
        return write_suite_case(row, case, work, red, green), None
    except (ValueError, OSError, tarfile.TarError, subprocess.SubprocessError) as error:
        failure = str(error)
    if work.exists():
        shutil.rmtree(work)
    return None, failure


def candidates(rows, repo, limit):
    pool = [
        row for row in rows if row["repo"] == repo
        and 70 <= len(row["problem_statement"]) <= 6500
        and 1 <= len(parsed(row["FAIL_TO_PASS"])) <= 8
        and len(row["test_patch"]) <= 20000
    ]
    return sorted(pool, key=lambda row: sha256(
        ("topos-repo-30-v1:" + row["instance_id"]).encode()
    ).hexdigest())[:limit]


def write_manifest(root, results, dataset):
    # 清单可精确复查基线、测试和源提交。评测提示与验收位于同目录的独立材料。
    manifest = {
        "dataset": "SWE-bench/SWE-bench_Verified",
        "datasetSha256": sha256(dataset.read_bytes()).hexdigest(),
        "tasks": results,
    }
    path = root / "manifest.json"
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    suite = [
        {
            "id": item["instance_id"],
            "category": item["repo"],
            "source": item["issue_url"],
            "baseCommit": item["base_commit"],
            "fixture": "./" + os.path.relpath(item["fixture"], root),
            "stages": [
                {
                    "prompt": item["prompt"],
                    "probes": [{"name": "上游失败转通过及相关回归测试", "script": "./" + os.path.relpath(Path(item["fixture"]).parent / "probe.mjs", root), "timeoutMs": 70000}],
                },
            ],
        }
        for item in results
    ]
    (root / "suite.mjs").write_text("export default " + json.dumps(suite, ensure_ascii=False, indent=2) + ";\n")


def reconstruct(selection, rows, root, python, workers):
    source = {row["instance_id"]: row for row in rows}
    selected = []
    for expected in selection["tasks"]:
        row = source[expected["instance_id"]]
        if (
            row["base_commit"] != expected["base_commit"]
            or sha256(row["patch"].encode()).hexdigest() != expected["source_patch_sha256"]
            or sha256(row["test_patch"].encode()).hexdigest() != expected["test_patch_sha256"]
        ):
            raise ValueError(f"upstream-drift: {row['instance_id']}")
        selected.append((row, expected))
    futures = [
        (row, expected, workers.submit(prepare_case, row, root, python))
        for row, expected in selected
    ]
    for row, expected, future in futures:
        actual, failure = future.result()
        if actual is None or any(
            actual[key] != expected[key] for key in ("fail_tests", "pass_tests")
        ):
            raise ValueError(f"qualification failed: {row['instance_id']}: {failure}")
        print("RED/GREEN", row["instance_id"], flush=True)
        yield actual


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("dataset", type=Path)
    parser.add_argument("root", type=Path)
    parser.add_argument("--python", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--limit", type=int, default=35)
    parser.add_argument("--selection", type=Path)
    args = parser.parse_args()
    rows = json.loads(args.dataset.read_text())
    root = args.root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if args.selection:
        with ThreadPoolExecutor(args.workers) as workers:
            selection = json.loads(args.selection.read_text())
            results = list(reconstruct(selection, rows, root, args.python, workers))
        write_manifest(root, results, args.dataset)
        print(f"qualified {len(results)}", flush=True)
        return
    valid = []
    rejection_log = root / "qualification.jsonl"
    with rejection_log.open("w") as audit, ThreadPoolExecutor(args.workers) as workers:
        pools = {repo: candidates(rows, repo, args.limit) for repo in QUOTAS}
        pending = {repo: [] for repo in QUOTAS}
        for index in range(args.limit):
            for repo, pool in pools.items():
                if index < len(pool):
                    row = pool[index]
                    pending[repo].append((row, workers.submit(prepare_case, row, root, args.python)))
        for repo, quota in QUOTAS.items():
            submitted = pending[repo]
            chosen = []
            for row, future in submitted:
                item, error = future.result()
                accepted = item is not None
                audit.write(json.dumps({"id": row["instance_id"], "qualifies": accepted, "failure": error}) + "\n")
                audit.flush()
                print("RED/GREEN" if accepted else "skip", row["instance_id"], error or "", flush=True)
                if accepted and len(chosen) < quota:
                    chosen.append(item)
            valid.extend(chosen)
            print(repo, f"{len(chosen)}/{quota}", flush=True)
    write_manifest(root, valid, args.dataset)
    print(f"qualified {len(valid)}", flush=True)
    if len(valid) < sum(QUOTAS.values()):
        raise SystemExit(2)


if __name__ == "__main__":
    main()
