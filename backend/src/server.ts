import { ai } from "./ai.ts";
import { app } from "./app.ts";
import { config } from "./config.ts";
import { migrate } from "./db.ts";
import { addMissingHashes, resumeUnfinished } from "./ingest.ts";

await migrate();
await addMissingHashes();
if (ai.problem) console.warn(ai.problem);
else await resumeUnfinished();

app.listen(config.port, config.host, (error) => {
  if (error) throw error; // for example when the port is already taken
  console.log(`Backend listening on http://${config.host}:${config.port}`);
});
