# frozen_string_literal: true
require "yaml"
require "open3"

def require_guard(condition, message)
  abort(message) unless condition
end

workflows = Dir[".github/workflows/*.yml"].to_h do |path|
  document = YAML.safe_load(File.read(path), aliases: true)
  require_guard(document.is_a?(Hash), "Invalid workflow: #{path}")
  document.fetch("jobs").each_value do |job|
    job.fetch("steps", []).each do |step|
      next unless step["run"]
      _, error, status = Open3.capture3("bash", "-n", stdin_data: step["run"])
      require_guard(status.success?, "Invalid shell in #{path}: #{error}")
    end
  end
  [File.basename(path), document]
end

deploy = workflows.fetch("azure-staging.yml")
publish = workflows.fetch("azure-staging-bootstrap-image.yml")
trigger = deploy.fetch("on", deploy[true]).fetch("workflow_run")
require_guard(trigger["workflows"] == ["CI"] && trigger["branches"] == ["sprint-2-dev"] && trigger["types"] == ["completed"], "Deployment must follow Sprint 2 CI only")
require_guard(publish.fetch("on", publish[true]).keys == ["workflow_dispatch"], "Bootstrap publication must remain manual")
[[deploy, "deploy"], [publish, "publish"]].each do |workflow, name|
  job = workflow.fetch("jobs").fetch(name)
  require_guard(workflow["permissions"] == {}, "Workflow permissions must default to none")
  require_guard(workflow.dig("concurrency", "cancel-in-progress") == false, "Never cancel deployment midway")
  require_guard(job["environment"] == "staging", "Staging environment protection is required")
  first = job.fetch("steps").first.fetch("run")
  [".github/workflows/ci.yml", '.event == "push"', '.head_branch == "sprint-2-dev"', '.head_sha == $sha', '.head_repository.full_name == $repo', '.conclusion == "success"', "git/ref/heads/sprint-2-dev"].each do |guard|
    require_guard(first.include?(guard), "Missing pre-checkout release guard: #{guard}")
  end
  checkout = job["steps"].find { |step| step["uses"].to_s.start_with?("actions/checkout@") }
  require_guard(checkout && checkout.dig("with", "persist-credentials") == false && checkout.dig("with", "ref").include?("sha"), "Checkout must use the verified SHA without persisted credentials")
  %w[PUBLIC_IMAGE_APPROVED_SHA PUBLIC_IMAGE_REVIEWED_SHA PUBLIC_IMAGE_REVIEW_REFERENCE].each do |name|
    require_guard(job.fetch("env").fetch(name).include?("vars.#{name}"), "Missing explicit publication approval gate")
  end
end
require_guard(publish.dig("jobs", "publish", "if").include?("github.event.repository.default_branch"), "Publisher must run from the default branch")
require_guard(!publish.dig("jobs", "publish", "permissions").key?("id-token"), "Image publishing must not receive Azure OIDC permission")
require_guard(deploy.dig("jobs", "deploy", "if").include?("head_repository.full_name == github.repository"), "Reject foreign CI repositories")
puts "Workflow YAML, shell syntax and staging trust guards verified."
