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
    "NODE_ENV":"production", "DEMO_SEED":"false", "DATABASE_SSL_MODE":"verify-full", "HARBORX_PG_HOST":"pg.postgres.database.azure.com", "HARBORX_DATABASE":"harborx"
}.items()] + [{"name":"DATABASE_URL", "secretRef":"database"}]
environment_id="/subscriptions/sub/resourceGroups/rg-harborx-staging/providers/Microsoft.App/managedEnvironments/env"
template = {"scale":{"minReplicas":0,"maxReplicas":1}, "containers":[{"name":"app", "image":"old@sha256:old", "env":env,
    "resources":{"cpu":0.25,"memory":"0.5Gi"}, "probes":[
    {"type":"Readiness","httpGet":{"path":"/api/health/ready","port":5000}},
    {"type":"Liveness","httpGet":{"path":"/api/health/live","port":5000}}]}]}
if scenario == "newer-scale-fields":
    template["scale"].update({"cooldownPeriod":300, "pollingInterval":30,
        "rules":[{"name":"http", "http":{"metadata":{"concurrentRequests":"10"}}}]})
if name == "git": print(sha)
elif name == "gh":
    if "git/ref/heads" in args[1]:
        n = count("fresh")
        print("c" * 40 if scenario == "stale" or (scenario == "stale-promotion" and n >= 6) else sha)
    else:
        emit({"path":".github/workflows/ci.yml", "head_sha":sha,
              "head_repository":{"full_name":"Fish-Harbor-Catch/HarborX"},
              "head_branch":"sprint-2-dev", "event":"pull_request" if scenario == "pr" else "push",
              "status":"completed", "conclusion":"failure" if scenario == "ci-failed" else "success"})
elif name == "sleep": pass
elif name == "docker":
    if args[0]=="login": assert sys.stdin.read()=="fake-github-token"
    if args[0]=="push": print("sha: digest: " + digest + " size: 123")
    if args[0]=="manifest" and scenario=="private-image": sys.exit(1)
elif name == "curl":
    url = args[-1]
    if scenario == "candidate-failed" and "candidate.example" in url: sys.exit(22)
    if scenario == "public-failed" and "public.example" in url: sys.exit(22)
    emit({"status":"ok", "database":"embedded-postgresql" if scenario == "wrong-db" else "postgresql", "demo":False})
elif name == "az":
    if args[:2] == ["resource", "show"]:
        emit({"id":environment_id,"location":"eastasia","properties":{"environmentMode":"Express" if scenario=="express-environment" else "WorkloadProfiles","workloadProfiles":[{"workloadProfileType":"Consumption"}], "vnetConfiguration": {"infrastructureSubnetId":"/vnet"} if scenario=="custom-vnet" else {}}})
    elif args[:3] == ["postgres","flexible-server","show"]:
        emit({"location":"eastasia","version":"17","fullyQualifiedDomainName":"pg.postgres.database.azure.com","network":{"publicNetworkAccess":"Enabled"}})
    elif args[:4] == ["postgres","flexible-server","firewall-rule","list"]:
        emit([{"startIpAddress":"0.0.0.0" if scenario=="broad-firewall" else "8.8.8.8","endIpAddress":"255.255.255.255" if scenario=="broad-firewall" else "8.8.8.8"}])
    elif args[:3] == ["containerapp", "job", "show"]:
        emit({"location":os.environ.get("MOCK_LOCATION","eastasia"), "properties":{"environmentId":environment_id,"outboundIpAddresses":[] if scenario=="missing-job-ips" else ["8.8.8.8"],"workloadProfileName":"Consumption", "template":template,
            "configuration":{"triggerType":"Manual","replicaTimeout":600,"replicaRetryLimit":0,
            "manualTriggerConfig":{"parallelism":1,"replicaCompletionCount":1}}}})
    elif args[:3] == ["containerapp", "job", "start"]:
        override = json.loads(pathlib.Path(args[args.index("--yaml")+1]).read_text())
        assert override["containers"][0]["image"] == "ghcr.io/fish-harbor-catch/harborx@" + digest
        command=override["containers"][0]["command"]
        probe=command[:2]==["node","--input-type=module"]
        assert probe or command == ["node", "backend/scripts/migrate.js"]
        if probe: assert "stream.authorized" in command[-1]
        assert override["containers"][0]["env"] == env
        print("tls-1" if probe else "migration-1")
    elif args[:4] == ["containerapp", "job", "execution", "list"]:
        emit([])
    elif args[:4] == ["containerapp", "job", "execution", "show"]:
        tls="tls-1" in args
        print("Failed" if (scenario=="tls-failed" and tls) or (scenario=="migration-failed" and not tls) else "Running" if scenario=="migration-timeout" and not tls else "Succeeded")
    elif args[:2] == ["containerapp", "show"]:
        revision = "app--saaaaaaaaaaaa-r99-1" if (root / "promoted").exists() else "app--previous"
        emit({"id":"/subscriptions/sub/resourceGroups/rg-harborx-staging/providers/Microsoft.App/containerApps/app", "location":os.environ.get("MOCK_LOCATION","eastasia"), "properties":{"environmentId":environment_id,"outboundIpAddresses":["8.8.8.8"],"workloadProfileName":"Consumption", "configuration":{
            "secrets":[{"name":"database"}], "activeRevisionsMode":"Multiple", "ingress":{"fqdn":"public.example", "allowInsecure":False,
            "targetPort":5000,"traffic":[{"revisionName":revision,"weight":100,
            "latestRevision":scenario == "latest-traffic"}]}}}})
    elif args[:3] == ["containerapp", "revision", "show"]:
        revision = args[args.index("--revision")+1]
        candidate = revision != "app--previous"
        if candidate: template["containers"][0]["image"] = "ghcr.io/fish-harbor-catch/harborx@" + digest
        if not candidate and scenario == "prefixed-secret": template["containers"][0]["env"][-1]["secretRef"] = "app-database"
        emit({"properties":{"template":template,"active":True,"healthState":"Healthy",
            "fqdn":"candidate.example" if candidate else "previous.example"}})
    elif args[:1] == ["rest"]:
        patch = json.loads(pathlib.Path(args[args.index("--body")+1][1:]).read_text())
        assert set(patch["properties"]["template"]["scale"]) <= {"minReplicas", "maxReplicas", "rules"}
        template["scale"].pop("cooldownPeriod", None)
        template["scale"].pop("pollingInterval", None)
        template["containers"][0]["image"] = "ghcr.io/fish-harbor-catch/harborx@" + digest
        template["revisionSuffix"] = "saaaaaaaaaaaa-r99-1"
        assert patch == {"location":os.environ.get("MOCK_LOCATION","eastasia"), "properties":{"template":template}}
    elif args[:4] == ["containerapp", "ingress", "traffic", "set"]:
        if args[args.index("--revision-weight")+1] != "app--previous=100": (root / "promoted").touch()
    else: raise AssertionError(args)
else: raise AssertionError(name)
'''


@unittest.skipUnless(shutil.which("jq"), "jq required")
class DeploymentTests(unittest.TestCase):
    def run_release(self, scenario, location="eastasia", mock_location="eastasia"):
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
                   "AZURE_RESOURCE_GROUP":"rg-harborx-staging", "AZURE_SUBSCRIPTION_ID":"sub",
                   "GHCR_IMAGE":"ghcr.io/fish-harbor-catch/harborx", "PG_SERVER":"pg", "PG_DATABASE":"harborx",
                   "GITHUB_ACTOR":"reviewed-actor", "GITHUB_TOKEN":"fake-github-token",
                   "PUBLIC_IMAGE_APPROVED_SHA":"" if scenario=="unapproved" else SHA,
                   "PUBLIC_IMAGE_REVIEWED_SHA":"" if scenario=="unreviewed" else SHA,
                   "PUBLIC_IMAGE_REVIEW_REFERENCE":"review-record-123", "CONTAINER_APP":"app", "MIGRATION_JOB":"migrations",
                   "AZURE_LOCATION":location, "MOCK_LOCATION":mock_location}
            result = subprocess.run(["bash", str(SCRIPT)], env=env, capture_output=True, text=True, timeout=45)
            payload = root / "candidate-patch.json"
            result.patch = json.loads(payload.read_text()) if payload.exists() else None
            calls = [json.loads(line) for line in (root / "calls").read_text().splitlines()] if (root / "calls").exists() else []
            return result, calls

    @staticmethod
    def traffic(calls):
        return [c[c.index("--revision-weight")+1] for c in calls if c[:5] == ["az","containerapp","ingress","traffic","set"]]

    def test_publication_and_network_tls_fail_closed(self):
        for scenario in ("unapproved","unreviewed","private-image","broad-firewall","missing-job-ips","custom-vnet","express-environment","tls-failed"):
            with self.subTest(scenario=scenario):
                result,calls=self.run_release(scenario)
                self.assertNotEqual(result.returncode,0,result.stderr)
                self.assertEqual(self.traffic(calls),[])
                self.assertFalse(any(c[:2]==["az","rest"] for c in calls))
                if scenario not in ("private-image","tls-failed"):
                    self.assertFalse(any(c[0]=="docker" for c in calls))
                self.assertNotIn("fake-github-token",result.stdout+result.stderr+json.dumps(calls))
                self.assertFalse(any(c[:4]==["az","postgres","flexible-server","firewall-rule"] and "create" in c for c in calls))
                if scenario=="tls-failed":
                    self.assertEqual(len([c for c in calls if c[:4]==["az","containerapp","job","start"]]),1)

    def test_wrong_region_stops_before_build_or_migration(self):
        result, calls = self.run_release("success", location="japaneast")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(any(c[0]=="docker" or c[:4]==["az","containerapp","job","start"] for c in calls))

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

    def test_newer_scale_readback_is_projected_to_pinned_write_schema(self):
        result, calls = self.run_release("newer-scale-fields")
        self.assertEqual(result.returncode, 0, result.stderr)
        template = result.patch["properties"]["template"]
        self.assertEqual(template["scale"], {"minReplicas":0, "maxReplicas":1,
            "rules":[{"name":"http", "http":{"metadata":{"concurrentRequests":"10"}}}]})
        self.assertEqual(template["containers"][0]["resources"], {"cpu":0.25, "memory":"0.5Gi"})
        self.assertEqual(template["containers"][0]["env"][-1], {"name":"DATABASE_URL", "secretRef":"database"})
        self.assertEqual([p["type"] for p in template["containers"][0]["probes"]], ["Readiness", "Liveness"])
        self.assertEqual(set(result.patch["properties"]), {"template"})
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
