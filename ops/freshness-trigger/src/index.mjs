// Cron-only trigger (D-05): it only asks GitHub to run the check workflow.
// The check logic lives in .github/workflows/check-freshness.yml.
const worker = {
  async scheduled(_controller, env) {
    const res = await fetch(
      `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.WORKFLOW_FILE}/dispatches`,
      {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "havadis-freshness-trigger",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ref: "main" }),
      },
    );
    // A thrown error shows the cron invocation as failed in the dashboard; only the status is carried.
    if (!res.ok) throw new Error(`workflow_dispatch failed: ${res.status}`);
  },
};

export default worker;
