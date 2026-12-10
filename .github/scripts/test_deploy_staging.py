"""Offline deployment contract tests: no Azure, Docker, HTTP or database calls."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("deploy-staging.sh").resolve()
SHA = "a" * 40
DIGEST = "sha256:" + "b" * 64

# Each external command is replaced; jq remains real to exercise JSON contracts.
MOCK = r'''
import json, os, pathlib, sys
name = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
root = pathlib.Path(os.environ["MOCK_ROOT"])
scenario = os.environ["SCENARIO"]
with (root / "calls").open("a") as f:
    f.write(json.dumps([name, *args]) + "\n")
sha = "a" * 40
digest = "sha256:" + "b" * 64
def emit(x): print(json.dumps(x))
def count(key):
    p = root / key
    n = int(p.read_text()) + 1 if p.exists() else 1
    p.write_text(str(n))
    return n
env = [{"name": k, "value": v} for k, v in {
    "NODE_ENV":"production", "DEMO_SEED":"false", "DATABASE_SSL_MODE":"verify-full"
}.items()] + [{"name":"DATABASE_URL", "secretRef":"database"}]
template = {"containers":[{"name":"app", "image":"old@sha256:old", "env":env,
    "resources":{"cpu":0.5,"memory":"1Gi"}, "probes":[
    {"type":"Readiness","httpGet":{"path":"/api/health/ready","port":5000}},
    {"type":"Liveness","httpGet":{"path":"/api/health/live","port":5000}}]}]}
if name == "git": print(sha)
elif name == "gh":
    if "git/ref/heads" in args[1]:
        n = count("fresh")
        print("c" * 40 if scenario == "stale" or (scenario == "stale-promotion" and n >= 5) else sha)
    else:
        emit({"path":".github/workflows/ci.yml", "head_sha":sha,
              "head_repository":{"full_name":"Fish-Harbor-Catch/HarborX"},
              "head_branch":"sprint-2-dev", "event":"pull_request" if scenario == "pr" else "push",
              "status":"completed", "conclusion":"failure" if scenario == "ci-failed" else "success"})
elif name in ("docker", "sleep"): pass
elif name == "curl":
    url = args[-1]
    if scenario == "candidate-failed" and "candidate.example" in url: sys.exit(22)
    if scenario == "public-failed" and "public.example" in url: sys.exit(22)
    emit({"status":"ok", "database":"embedded-postgresql" if scenario == "wrong-db" else "postgresql", "demo":False})
elif name == "az":
    if args[:2] == ["acr", "show"]: print("registry.azurecr.io")
    elif args[:3] == ["acr", "repository", "show"]: print(digest)
    elif args[:2] == ["acr", "login"]: pass
    elif args[:3] == ["containerapp", "job", "show"]:
        emit({"location":"southeastasia", "properties":{"environmentId":"/env", "template":template,
            "configuration":{"triggerType":"Manual","replicaTimeout":600,"replicaRetryLimit":0,
            "manualTriggerConfig":{"parallelism":1,"replicaCompletionCount":1}}}})
    elif args[:3] == ["containerapp", "job", "start"]:
        override = json.loads(pathlib.Path(args[args.index("--yaml")+1]).read_text())
        assert override["containers"][0]["image"] == "registry.azurecr.io/harborx@" + digest
        assert override["containers"][0]["command"] == ["node", "backend/scripts/migrate.js"]
        assert override["containers"][0]["env"] == env
        print("migration-1")
    elif args[:4] == ["containerapp", "job", "execution", "show"]:
        print("Failed" if scenario == "migration-failed" else "Running" if scenario == "migration-timeout" else "Succeeded")
    elif args[:2] == ["containerapp", "show"]:
        revision = "app--saaaaaaaaaaaa-r99-1" if (root / "promoted").exists() else "app--previous"
        emit({"id":"/subscriptions/sub/resourceGroups/rg-harborx-staging/providers/Microsoft.App/containerApps/app", "location":"southeastasia", "properties":{"environmentId":"/env", "configuration":{
            "secrets":[{"name":"database"}], "activeRevisionsMode":"Multiple", "ingress":{"fqdn":"public.example", "allowInsecure":False,
            "targetPort":5000,"traffic":[{"revisionName":revision,"weight":100,
            "latestRevision":scenario == "latest-traffic"}]}}}})
    elif args[:3] == ["containerapp", "revision", "show"]:
        revision = args[args.index("--revision")+1]
        candidate = revision != "app--previous"
        if candidate: template["containers"][0]["image"] = "registry.azurecr.io/harborx@" + digest
        if not candidate and scenario == "prefixed-secret": template["containers"][0]["env"][-1]["secretRef"] = "app-database"
        emit({"properties":{"template":template,"active":True,"healthState":"Healthy",
            "fqdn":"candidate.example" if candidate else "previous.example"}})
    elif args[:1] == ["rest"]:
        patch = json.loads(pathlib.Path(args[args.index("--body")+1][1:]).read_text())
        template["containers"][0]["image"] = "registry.azurecr.io/harborx@" + digest
        template["revisionSuffix"] = "saaaaaaaaaaaa-r99-1"
        assert patch == {"location":"southeastasia", "properties":{"template":template}}
    elif args[:4] == ["containerapp", "ingress", "traffic", "set"]:
        if args[args.index("--revision-weight")+1] != "app--previous=100": (root / "promoted").touch()
    else: raise AssertionError(args)
else: raise AssertionError(name)
'''


@unittest.skipUnless(shutil.which("jq"), "jq required")
class DeploymentTests(unittest.TestCase):
    def run_release(self, scenario):
        with tempfile.TemporaryDirectory(prefix="harborx-cd-test-") as directory:
            root = Path(directory)
            binary = root / "bin"
            binary.mkdir()
            for name in ("az", "gh", "docker", "curl", "sleep", "git"):
                file = binary / name
                file.write_text(f"#!{sys.executable}\n" + MOCK)
                file.chmod(0o755)
            env = {**os.environ, "PATH":str(binary) + os.pathsep + os.environ["PATH"],
                   "MOCK_ROOT":directory, "SCENARIO":scenario, "RELEASE_SHA":SHA,
                   "CI_RUN_ID":"42", "GITHUB_REPOSITORY":"Fish-Harbor-Catch/HarborX",
                   "GITHUB_RUN_ID":"99", "GITHUB_RUN_ATTEMPT":"1", "RUNNER_TEMP":directory,
                   "GITHUB_STEP_SUMMARY":str(root / "summary"),
                   "AZURE_RESOURCE_GROUP":"rg-harborx-staging", "ACR_NAME":"registry",
                   "ACR_REPOSITORY":"harborx", "CONTAINER_APP":"app", "MIGRATION_JOB":"migrations"}
            result = subprocess.run(["bash", str(SCRIPT)], env=env, capture_output=True, text=True, timeout=45)
            calls = [json.loads(line) for line in (root / "calls").read_text().splitlines()]
            return result, calls

    @staticmethod
    def traffic(calls):
        return [c[c.index("--revision-weight")+1] for c in calls if c[:5] == ["az","containerapp","ingress","traffic","set"]]

    def test_success_orders_migration_verification_and_digest_promotion(self):
        result, calls = self.run_release("success")
        self.assertEqual(result.returncode, 0, result.stderr)
        start = next(i for i,c in enumerate(calls) if c[:4] == ["az","containerapp","job","start"])
        copy = next(i for i,c in enumerate(calls) if c[:2] == ["az","rest"])
        ready = next(i for i,c in enumerate(calls) if c[0] == "curl" and c[-1] == "https://candidate.example/api/health/ready")
        promote = next(i for i,c in enumerate(calls) if c[:5] == ["az","containerapp","ingress","traffic","set"])
        self.assertLess(start, copy)
        self.assertLess(copy, ready)
        self.assertLess(ready, promote)
        self.assertEqual(self.traffic(calls), ["app--saaaaaaaaaaaa-r99-1=100"])

    def test_stale_untrusted_or_failed_ci_never_touches_azure(self):
        for scenario in ("stale", "pr", "ci-failed"):
            with self.subTest(scenario=scenario):
                result, calls = self.run_release(scenario)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(any(c[0] == "az" for c in calls))

    def test_revision_secret_refs_are_normalized_without_reading_values(self):
        result, calls = self.run_release("prefixed-secret")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.traffic(calls), ["app--saaaaaaaaaaaa-r99-1=100"])

    def test_migration_failures_do_not_create_revision_or_change_traffic(self):
        for scenario in ("migration-failed", "migration-timeout"):
            with self.subTest(scenario=scenario):
                result, calls = self.run_release(scenario)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(any(c[:2] == ["az","rest"] for c in calls))
                self.assertEqual(self.traffic(calls), [])

    def test_candidate_failure_or_late_stale_release_restores_previous(self):
        for scenario in ("candidate-failed", "stale-promotion"):
            with self.subTest(scenario=scenario):
                result, calls = self.run_release(scenario)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.traffic(calls), ["app--previous=100"])

    def test_post_promotion_failure_rolls_back(self):
        result, calls = self.run_release("public-failed")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.traffic(calls), ["app--saaaaaaaaaaaa-r99-1=100", "app--previous=100"])

    def test_unsafe_baseline_refused_before_migrations(self):
        for scenario in ("latest-traffic", "wrong-db"):
            with self.subTest(scenario=scenario):
                result, calls = self.run_release(scenario)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(any(c[:4] == ["az","containerapp","job","start"] for c in calls))


if __name__ == "__main__":
    unittest.main()
