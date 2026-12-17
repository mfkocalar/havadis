import { SOURCES } from "../../src/lib/config/sources.ts";
import { collect } from "./src/index.ts";

// Temporary, private Cron probe. The START window and the eight-slot limit bound the workload; remove the Cron trigger to stop it.
// the workload even if the client loses its connection during the experiment.
const sample = ["krebs", "cert-eu", "cisa", "hacker-news", "aws-security-bulletins", "sentinellabs", "cloudflare-security", "sans-isc"];
const probe = {
  async scheduled(event: { scheduledTime: number }, env: { START: string }) {
    const index = Math.floor((event.scheduledTime - Number(env.START)) / 60000);
    if (!Number.isInteger(index) || index < 0 || index >= sample.length) return;
    const source = SOURCES.find(s => s.id === sample[index] && s.enabled);
    if (!source) throw new Error("Missing sample");
    // collect picks a group by minute. With just one source its group is 0.
    const now = event.scheduledTime - event.scheduledTime % 300000;
    console.log("sample", source.id);
    const counts = await collect({
      async get() { return null; },
      async put(_key, payload) {
        console.log("bytes", payload.length);
        return {};
      },
    }, now, [source]);
    console.log("result", counts);
  },
};

export default probe;
