// rr-planner-cron: a tiny scheduled Cloudflare Worker. Every Monday it asks the planner to put the weekly
// "needs a post" nudge on Google Calendar (Pages sites can't run on a schedule themselves).
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fetch("https://redemption-rescue-animals.pages.dev/planner/cron/weekly", { method: "POST", headers: { "x-cron-key": env.CRON_KEY } }));
  },
};
